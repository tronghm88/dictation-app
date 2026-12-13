import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { Transform, type TransformCallback } from 'node:stream';
import busboy from 'busboy';
import type { AudioStore } from '../audio/audio-store';
import { type AudioFormat, detectAudioFormat, MAGIC_BYTES_LENGTH } from './magic-bytes';

/** Content type stored with the original upload (the worker reads the format with ffprobe). */
const CONTENT_TYPES: Record<AudioFormat, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

/** The multipart part that carries the file (contracts: `multipart/form-data` with `file`). */
export const FILE_FIELD = 'file';

/** A refusal of the upload, answered with `status` and `code` (no file data in it). */
export class UploadRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
  ) {
    super(code);
    this.name = 'UploadRefused';
  }
}

/** The client closed the connection before the body was complete (SC-009). */
export class UploadAborted extends Error {
  constructor() {
    super('The client closed the upload');
    this.name = 'UploadAborted';
  }
}

export interface ReceivedUpload {
  /** lower-case hex SHA-256 of the file */
  sha256: string;
  bytes: number;
  format: AudioFormat;
  /** File name as sent by the browser (untrusted; may be empty) */
  fileName: string;
}

/**
 * Hashes and counts the file while it passes, and holds the first bytes back until the format
 * is known: a file that is not audio fails before anything reaches the store.
 */
class Inspector extends Transform {
  readonly hash = createHash('sha256');
  bytes = 0;
  format: AudioFormat | null = null;
  private head: Buffer[] = [];
  private headBytes = 0;
  private decided = false;

  constructor(private readonly onFormat: (format: AudioFormat) => void) {
    super();
  }

  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    if (this.decided) return done(null, chunk);
    this.head.push(chunk);
    this.headBytes += chunk.length;
    if (this.headBytes < MAGIC_BYTES_LENGTH) return done();
    this.decide(done);
  }

  override _flush(done: TransformCallback): void {
    if (this.decided) return done();
    this.decide(done);
  }

  private decide(done: TransformCallback): void {
    this.decided = true;
    const head = Buffer.concat(this.head);
    this.head = [];
    this.format = detectAudioFormat(head);
    if (!this.format) return done(notAudio());
    this.onFormat(this.format);
    done(null, head);
  }
}

function notAudio(): UploadRefused {
  return new UploadRefused(422, 'not_audio', 'This is not a supported audio file.');
}

/**
 * Reads a `multipart/form-data` body with exactly one file part (`file`) and streams that file
 * to `store.uploadStream(key)` (spec 004 research R10). Nothing is buffered beyond the stream
 * buffers: the store reads as fast as it can upload, and busboy and the socket wait (back-
 * pressure). The first bytes decide the format before the upload starts.
 *
 * The whole request body is counted too (chunked bodies have no `Content-Length`): more than
 * `maxRequestBytes` fails at once with `file_too_large`, and so does a second file or a file
 * under another name, so extra parts are never read to the end (security review L5).
 *
 * On any failure the returned promise rejects only after the store upload has settled, so the
 * caller can delete `key` without racing it. Rejections: `UploadRefused` (413 file_too_large,
 * 422 not_audio / one_file_only / validation_error, 400 malformed_body), `UploadAborted`, or the
 * store's own error (`AudioStoreFull`, `AudioStoreUnavailable`, a ProblemException).
 */
export async function receiveAudioUpload(
  req: IncomingMessage,
  store: AudioStore,
  key: string,
  maxFileBytes: number,
  maxRequestBytes: number,
): Promise<ReceivedUpload> {
  let parser: busboy.Busboy;
  try {
    parser = busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      limits: { files: 1, fileSize: maxFileBytes, fields: 10, fieldSize: 1024, parts: 20 },
    });
  } catch {
    throw new UploadRefused(422, 'validation_error', 'Send multipart/form-data with one part "file".');
  }

  let failure: Error | undefined;
  let inspector: Inspector | undefined;
  let upload: Promise<{ bytes: number }> | undefined;
  let piped: Promise<void> | undefined;
  let fileName = '';
  let tooLarge = false;
  let sawFile = false;
  let requestBytes = 0;

  await new Promise<void>((resolve) => {
    const countBytes = (chunk: Buffer): void => {
      requestBytes += chunk.length;
      if (requestBytes > maxRequestBytes) {
        tooLarge = true;
        fail(new UploadRefused(413, 'file_too_large', 'The upload is larger than the upload limit.'));
      }
    };
    const fail = (err: Error): void => {
      failure ??= err;
      inspector?.destroy(err);
      req.off('data', countBytes);
      req.unpipe(parser);
      resolve();
    };

    parser.on('file', (field, stream, info) => {
      if (sawFile || field !== FILE_FIELD) {
        // a second file part, or a file under another name: refused at once, not read
        stream.resume();
        fail(sawFile ? oneFileOnly() : wrongField());
        return;
      }
      sawFile = true;
      fileName = info.filename ?? '';
      const current = new Inspector((format) => {
        upload = store.uploadStream(key, current, CONTENT_TYPES[format]);
        upload.catch((err: Error) => fail(err));
      });
      inspector = current;
      // Errors are collected in `failure`; a late destroy (store error after the part ended)
      // must not become an unhandled 'error' event.
      current.on('error', () => undefined);
      stream.on('limit', () => {
        tooLarge = true;
        fail(new UploadRefused(413, 'file_too_large', 'The file is larger than the upload limit.'));
      });
      piped = pipeline(stream, current).catch((err: Error) => fail(err));
    });
    parser.on('filesLimit', () => fail(oneFileOnly()));
    parser.on('error', () => fail(new UploadRefused(400, 'malformed_body', 'The upload is not a valid multipart body.')));
    parser.on('close', () => resolve());
    req.on('close', () => {
      if (!req.complete) fail(new UploadAborted());
    });
    req.on('data', countBytes);
    req.pipe(parser);
  });

  // Let the file part and the store upload settle before answering, so the caller's delete of
  // `key` cannot run before the upload has finished or been aborted.
  await piped;
  const stored = upload ? await upload.then((r) => r, (err: Error) => ((failure ??= err), undefined)) : undefined;

  if (failure) throw failure;
  if (tooLarge) throw new UploadRefused(413, 'file_too_large', 'The file is larger than the upload limit.');
  if (!sawFile || !inspector) throw wrongField();
  if (!inspector.format || !stored) throw notAudio();
  return { sha256: inspector.hash.digest('hex'), bytes: inspector.bytes, format: inspector.format, fileName };
}

function oneFileOnly(): UploadRefused {
  return new UploadRefused(422, 'one_file_only', 'Upload one file at a time.');
}

function wrongField(): UploadRefused {
  return new UploadRefused(422, 'validation_error', 'Send multipart/form-data with one part "file".');
}
