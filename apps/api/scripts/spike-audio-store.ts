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
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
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

async function main(): Promise<void> {
  const [cmd, arg, ttl] = process.argv.slice(2);
  if (cmd === 'presign' && arg) return presign(arg, Number(ttl ?? '20'));
  if (cmd === 'head' && arg) return head(arg);
  if (cmd === 'delete' && arg) return remove(arg);
  console.error('usage: presign <out.json> <ttlSeconds> | head <key> | delete <key>');
  process.exit(2);
}

main().catch((e: unknown) => {
  // Error name and HTTP status only: SDK error messages can contain request details.
  const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  console.error(JSON.stringify({ error: (e as Error).name, status }));
  process.exit(1);
});
