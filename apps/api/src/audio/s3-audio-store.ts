/**
 * `AudioStore` on an S3-compatible endpoint with the AWS SDK v3 (spec 002 research R3). Checked
 * against the Supabase S3 endpoint by the spikes (002 T001: presigned PUT/GET, HeadObject; 004
 * T001: streamed `Upload`, `CopyObject`), so no Supabase-only fallback is needed.
 *
 * Errors are mapped to `AudioStoreUnavailable` / `AudioStoreFull` with short messages (error
 * name and HTTP status only): no key, URL or credential ends up in an error message or log.
 */
import { PassThrough, Transform, type Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ConfiguredAudioConfig } from './audio.config';
import {
  type AudioStore,
  AudioStoreFull,
  type ListPage,
  AudioStoreUnavailable,
  type PresignedGet,
  type PresignedPut,
  type StoredObject,
} from './audio-store';

/** Streamed upload parts: 5 MiB (the S3 minimum), two in flight (004 T001 spike settings). */
const PART_SIZE = 5 * 1024 * 1024;
const QUEUE_SIZE = 2;

interface SdkError {
  name?: string;
  Code?: string;
  $metadata?: { httpStatusCode?: number };
}

const FULL_CODES = new Set(['EntityTooLarge', 'QuotaExceeded', 'InsufficientStorage', 'StorageQuotaExceeded']);
const NOT_FOUND_CODES = new Set(['NotFound', 'NoSuchKey']);

function statusOf(err: unknown): number | undefined {
  return (err as SdkError | null)?.$metadata?.httpStatusCode;
}

function codeOf(err: unknown): string {
  const e = err as SdkError | null;
  return e?.Code ?? e?.name ?? 'Error';
}

export function isNotFound(err: unknown): boolean {
  return statusOf(err) === 404 || NOT_FOUND_CODES.has(codeOf(err));
}

/** Maps an SDK or network error to one of the two store errors. */
export function mapStoreError(err: unknown, action: string): Error {
  const status = statusOf(err);
  const code = codeOf(err);
  if (status === 413 || status === 507 || FULL_CODES.has(code)) {
    return new AudioStoreFull(`Audio store refused ${action}: ${code}${status ? ` (${status})` : ''}`);
  }
  return new AudioStoreUnavailable(`Audio store ${action} failed: ${code}${status ? ` (${status})` : ''}`);
}

export class S3AudioStore implements AudioStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(
    config: ConfiguredAudioConfig,
    private readonly now: () => number = Date.now,
  ) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.credentials.accessKeyId,
        secretAccessKey: config.credentials.secretAccessKey,
      },
    });
  }

  /**
   * Only `Content-Type` is signed, as in the spike; the size was checked before presigning and
   * is checked again with `head` before a lesson is stored.
   */
  async presignPut(key: string, contentType: string, _sizeBytes: number, ttlS: number): Promise<PresignedPut> {
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      { expiresIn: ttlS },
    );
    return { url, method: 'PUT', headers: { 'Content-Type': contentType }, expiresAt: this.expiry(ttlS) };
  }

  async presignGet(key: string, ttlS: number): Promise<PresignedGet> {
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: ttlS,
    });
    return { url, expiresAt: this.expiry(ttlS) };
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { bytes: Number(r.ContentLength ?? 0), contentType: r.ContentType ?? null };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw mapStoreError(err, 'head');
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      if (isNotFound(err)) return;
      throw mapStoreError(err, 'delete');
    }
  }

  /** Streams the body in parts; an error aborts the multipart upload, so no object remains. */
  async uploadStream(key: string, body: Readable, contentType: string): Promise<{ bytes: number }> {
    let bytes = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        bytes += chunk.length;
        done(null, chunk);
      },
    });
    const piped = new PassThrough();
    body.on('error', (err) => piped.destroy(err));
    body.pipe(counter).pipe(piped);
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: piped, ContentType: contentType },
      partSize: PART_SIZE,
      queueSize: QUEUE_SIZE,
      leavePartsOnError: false,
    });
    try {
      await upload.done();
    } catch (err) {
      throw mapStoreError(err, 'upload');
    }
    return { bytes };
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: toKey,
          CopySource: `${this.bucket}/${fromKey.split('/').map(encodeURIComponent).join('/')}`,
        }),
      );
    } catch (err) {
      throw mapStoreError(err, 'copy');
    }
  }

  async list(prefix: string, next?: string): Promise<ListPage> {
    try {
      const r = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: next, MaxKeys: 1000 }),
      );
      const objects = (r.Contents ?? [])
        .filter((o): o is typeof o & { Key: string; LastModified: Date } => !!o.Key && o.LastModified instanceof Date)
        .map((o) => ({ key: o.Key, lastModified: o.LastModified }));
      return r.IsTruncated && r.NextContinuationToken ? { objects, next: r.NextContinuationToken } : { objects };
    } catch (err) {
      throw mapStoreError(err, 'list');
    }
  }

  private expiry(ttlS: number): Date {
    return new Date(this.now() + ttlS * 1000);
  }
}
