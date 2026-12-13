/**
 * The private object store for lesson audio (spec 002 research R3, spec 004 research R10). The
 * api is the only component with storage credentials; the worker and the browser get presigned
 * links with a short lifetime. Presigned URLs are bearer credentials until they expire: callers
 * must never log them.
 *
 * Object keys are opaque (004 research R10): the owner lives in the database, not in the key,
 * so moving a lesson between accounts needs no rename.
 */
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

/** Injection token of the `AudioStore` (AudioModule). */
export const AUDIO_STORE = Symbol('AUDIO_STORE');

/** Content type of every stored playback file (AAC in MP4, spec 002 research R4). */
export const PLAYBACK_CONTENT_TYPE = 'audio/mp4';

export interface PresignedPut {
  url: string;
  method: 'PUT';
  /** The uploader must send exactly these headers. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface PresignedGet {
  url: string;
  expiresAt: Date;
}

export interface StoredObject {
  bytes: number;
  contentType: string | null;
}

/** One object of a `list` page. */
export interface ListedObject {
  key: string;
  lastModified: Date;
}

export interface ListPage {
  objects: ListedObject[];
  /** Pass to the next `list` call; absent on the last page. */
  next?: string;
}

export interface AudioStore {
  /** Upload link for one object. `sizeBytes` is checked by the caller before and by `head` after. */
  presignPut(key: string, contentType: string, sizeBytes: number, ttlS: number): Promise<PresignedPut>;
  /** Play/download link (supports `Range`). */
  presignGet(key: string, ttlS: number): Promise<PresignedGet>;
  /** Size and content type, or null when the object does not exist. */
  head(key: string): Promise<StoredObject | null>;
  /** Deletes the object; deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
  /** Streams a body to the store without keeping it in memory (learner upload, 004 research R10). */
  uploadStream(key: string, body: Readable, contentType: string): Promise<{ bytes: number }>;
  /** Server-side copy (approved suggestion copies its audio, 004 research R4). */
  copy(fromKey: string, toKey: string): Promise<void>;
  /** One page (up to 1 000 objects) of the keys under `prefix` (orphan sweep). */
  list(prefix: string, next?: string): Promise<ListPage>;
}

/** The store cannot be reached (network error, timeout, 5xx). Maps to `502 audio_store_unavailable`. */
export class AudioStoreUnavailable extends Error {
  constructor(message = 'The audio store cannot be reached') {
    super(message);
    this.name = 'AudioStoreUnavailable';
  }
}

/** The store refused the object for size or quota reasons (413 / 507 / quota errors). */
export class AudioStoreFull extends Error {
  constructor(message = 'The audio store is full or refused the object size') {
    super(message);
    this.name = 'AudioStoreFull';
  }
}

/** Key of a playback file: `audio/{uuid}.m4a`. */
export function newAudioKey(): string {
  return `audio/${randomUUID()}.m4a`;
}

/**
 * Key of the playback file of a `transcribe_audio` job: `audio/{jobId}.m4a` (security review M2).
 * Job ids are UUIDs (v7), so the key has the same `audio/{uuid}.m4a` form. Only the job's
 * `audio-upload-url` makes keys from job ids; every other key is a random `newAudioKey()`.
 */
export function jobAudioKey(jobId: string): string {
  const id = jobId.toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new Error('Invalid job id');
  return `audio/${id}.m4a`;
}

/**
 * Key of a learner's original upload while the lesson is prepared: `uploads/{uuid}`. No account
 * data: the key reaches the worker inside the presigned URL of the job payload (Principles I and
 * III; security review L1). The owner is in the `videos` row. Older `uploads/{userId}/{uuid}`
 * keys still in flight keep working: the key is only stored and passed on, never parsed.
 */
export function uploadKey(): string {
  return `uploads/${randomUUID()}`;
}
