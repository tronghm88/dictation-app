/**
 * Spike T001 (spec 002, research R3): presigned PUT and GET on an S3-compatible store
 * (Supabase Storage S3 endpoint), made with the AWS SDK v3 presigner.
 *
 * Not production code. Reads the store settings from environment variables only and never
 * prints a secret or a presigned URL. The URLs go to a file (mode 0600) that the worker spike
 * (apps/worker/spikes/audio_store/spike_upload.py) reads and then deletes.
 *
 *   ts-node --transpile-only scripts/spike-audio-store.ts presign <out.json> <ttlSeconds>
 *   ts-node --transpile-only scripts/spike-audio-store.ts head <key>
 *   ts-node --transpile-only scripts/spike-audio-store.ts delete <key>
 *
 * Spike T001 (spec 004, research R10): streamed upload, aborted upload and server-side copy.
 *
 *   ts-node --transpile-only scripts/spike-audio-store.ts stream <sizeMB>
 *   ts-node --transpile-only scripts/spike-audio-store.ts abort <sizeMB>
 *   ts-node --transpile-only scripts/spike-audio-store.ts copy
 *
 * The settings may come from apps/api/.env (loaded with dotenv; values are never printed).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { writeFileSync } from 'node:fs';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  ListMultipartUploadsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
// Spike only: dotenv is a dev tool here, not an api dependency.
// eslint-disable-next-line @typescript-eslint/no-require-imports, import/no-extraneous-dependencies
require('dotenv').config({ quiet: true });
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const REQUIRED = [
  'AUDIO_STORE_ENDPOINT',
  'AUDIO_STORE_REGION',
  'AUDIO_STORE_BUCKET',
  'AUDIO_STORE_ACCESS_KEY_ID',
  'AUDIO_STORE_SECRET_ACCESS_KEY',
] as const;

const CONTENT_TYPE = 'audio/mp4';

function env(name: (typeof REQUIRED)[number]): string {
  return process.env[name] ?? '';
}

function client(): S3Client {
  const missing = REQUIRED.filter((n) => !process.env[n]);
  if (missing.length > 0) {
    console.error(`missing environment variables: ${missing.join(', ')}`);
    process.exit(2);
  }
  return new S3Client({
    endpoint: env('AUDIO_STORE_ENDPOINT'),
    region: env('AUDIO_STORE_REGION'),
    forcePathStyle: (process.env.AUDIO_STORE_FORCE_PATH_STYLE ?? 'true') !== 'false',
    credentials: {
      accessKeyId: env('AUDIO_STORE_ACCESS_KEY_ID'),
      secretAccessKey: env('AUDIO_STORE_SECRET_ACCESS_KEY'),
    },
  });
}

function sdkVersions(): Record<string, string> {
  const v = (pkg: string): string => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require(`${pkg}/package.json`) as { version: string }).version;
    } catch {
      return 'unknown';
    }
  };
  return {
    '@aws-sdk/client-s3': v('@aws-sdk/client-s3'),
    '@aws-sdk/s3-request-presigner': v('@aws-sdk/s3-request-presigner'),
    '@aws-sdk/lib-storage': v('@aws-sdk/lib-storage'),
  };
}

async function presign(outPath: string, ttlS: number): Promise<void> {
  const s3 = client();
  const bucket = env('AUDIO_STORE_BUCKET');
  const key = `spike/${randomUUID()}.m4a`;
  const putUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: CONTENT_TYPE }),
    { expiresIn: ttlS },
  );
  const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: ttlS,
  });
  writeFileSync(
    outPath,
    JSON.stringify({ key, contentType: CONTENT_TYPE, ttlS, putUrl, getUrl, createdAt: Date.now() }),
    { mode: 0o600 },
  );
  console.log(JSON.stringify({ step: 'presign', key, ttlS, sdk: sdkVersions() }));
}

async function head(key: string): Promise<void> {
  const s3 = client();
  try {
    const r = await s3.send(new HeadObjectCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Key: key }));
    console.log(
      JSON.stringify({ step: 'head', key, found: true, bytes: r.ContentLength, contentType: r.ContentType }),
    );
  } catch (e) {
    const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    console.log(JSON.stringify({ step: 'head', key, found: false, status, error: (e as Error).name }));
  }
}

async function remove(key: string): Promise<void> {
  const s3 = client();
  await s3.send(new DeleteObjectCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Key: key }));
  console.log(JSON.stringify({ step: 'delete', key, ok: true }));
}

/** A stream of random bytes, produced in 1 MiB chunks, so the file is never held in memory. */
function randomStream(sizeMB: number, onChunk?: (sentMB: number) => void): Readable {
  let sent = 0;
  return new Readable({
    read() {
      if (sent >= sizeMB) return this.push(null);
      sent += 1;
      onChunk?.(sent);
      this.push(randomBytes(1024 * 1024));
    },
  });
}

async function statusOf(s3: S3Client, key: string): Promise<{ found: boolean; bytes?: number }> {
  try {
    const r = await s3.send(new HeadObjectCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Key: key }));
    return { found: true, bytes: r.ContentLength };
  } catch {
    return { found: false };
  }
}

async function openMultipartUploads(s3: S3Client, key: string): Promise<number | string> {
  try {
    const r = await s3.send(
      new ListMultipartUploadsCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Prefix: key }),
    );
    return (r.Uploads ?? []).length;
  } catch (e) {
    return `not supported (${(e as Error).name})`;
  }
}

async function stream(sizeMB: number): Promise<void> {
  const s3 = client();
  const key = `spike/${randomUUID()}.bin`;
  const rssBefore = process.memoryUsage().rss;
  let rssMax = rssBefore;
  const started = Date.now();
  const upload = new Upload({
    client: s3,
    params: { Bucket: env('AUDIO_STORE_BUCKET'), Key: key, Body: randomStream(sizeMB), ContentType: 'application/octet-stream' },
    partSize: 5 * 1024 * 1024,
    queueSize: 2,
  });
  upload.on('httpUploadProgress', () => {
    rssMax = Math.max(rssMax, process.memoryUsage().rss);
  });
  await upload.done();
  const seconds = (Date.now() - started) / 1000;
  const st = await statusOf(s3, key);
  await s3.send(new DeleteObjectCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Key: key }));
  const after = await statusOf(s3, key);
  console.log(
    JSON.stringify({
      step: 'stream',
      sizeMB,
      ok: st.found && st.bytes === sizeMB * 1024 * 1024,
      bytes: st.bytes,
      seconds,
      rssGrowthMB: Math.round((rssMax - rssBefore) / 1024 / 1024),
      deletedAfter: !after.found,
      sdk: sdkVersions(),
    }),
  );
}

async function abort(sizeMB: number): Promise<void> {
  const s3 = client();
  const key = `spike/${randomUUID()}.bin`;
  const stopAt = Math.max(1, Math.floor(sizeMB / 2));
  const controller = new AbortController();
  const upload = new Upload({
    client: s3,
    params: { Bucket: env('AUDIO_STORE_BUCKET'), Key: key, Body: randomStream(sizeMB, (mb) => { if (mb === stopAt) controller.abort(); }) },
    partSize: 5 * 1024 * 1024,
    queueSize: 2,
    abortController: controller,
  });
  let aborted = false;
  try {
    await upload.done();
  } catch (e) {
    aborted = (e as Error).name === 'AbortError' || controller.signal.aborted;
  }
  const st = await statusOf(s3, key);
  const open = await openMultipartUploads(s3, key);
  if (st.found) await s3.send(new DeleteObjectCommand({ Bucket: env('AUDIO_STORE_BUCKET'), Key: key }));
  console.log(
    JSON.stringify({ step: 'abort', sizeMB, stoppedAtMB: stopAt, aborted, objectLeft: st.found, openMultipartUploads: open }),
  );
}

async function copy(): Promise<void> {
  const s3 = client();
  const bucket = env('AUDIO_STORE_BUCKET');
  const from = `spike/${randomUUID()}.m4a`;
  const to = `spike/${randomUUID()}.m4a`;
  const body = randomBytes(256 * 1024);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: from, Body: body, ContentType: CONTENT_TYPE }));
  let error: string | undefined;
  try {
    await s3.send(new CopyObjectCommand({ Bucket: bucket, Key: to, CopySource: `${bucket}/${from}` }));
  } catch (e) {
    error = (e as Error).name;
  }
  const a = await statusOf(s3, from);
  const b = await statusOf(s3, to);
  for (const k of [from, to]) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: k })).catch(() => undefined);
  }
  console.log(
    JSON.stringify({ step: 'copy', ok: !error && b.found && b.bytes === body.length, error, sourceKept: a.found, copyBytes: b.bytes }),
  );
}

async function main(): Promise<void> {
  const [cmd, arg, ttl] = process.argv.slice(2);
  if (cmd === 'presign' && arg) return presign(arg, Number(ttl ?? '20'));
  if (cmd === 'head' && arg) return head(arg);
  if (cmd === 'delete' && arg) return remove(arg);
  if (cmd === 'stream') return stream(Number(arg ?? '50'));
  if (cmd === 'abort') return abort(Number(arg ?? '20'));
  if (cmd === 'copy') return copy();
  console.error('usage: presign <out.json> <ttlSeconds> | head <key> | delete <key> | stream <MB> | abort <MB> | copy');
  process.exit(2);
}

main().catch((e: unknown) => {
  // Error name and HTTP status only: SDK error messages can contain request details.
  const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  console.error(JSON.stringify({ error: (e as Error).name, status }));
  process.exit(1);
});
