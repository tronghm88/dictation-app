import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  type AudioStore,
  AudioStoreFull,
  AudioStoreUnavailable,
  type PresignedGet,
  type PresignedPut,
  type StoredObject,
} from '../../src/audio/audio-store';

type Method = 'presignPut' | 'presignGet' | 'head' | 'delete' | 'uploadStream' | 'copy';

interface FakeObject {
  body: Buffer;
  contentType: string | null;
}

/**
 * In-memory `AudioStore` for tests (spec 002 T017). Never talks to a real store. Failures can be
 * set per method: `fail('head', 'unavailable')`. URLs are fake `https://fake-audio-store.test/…`
 * values with a random token, so tests can check that they are not logged or stored.
 */
export class FakeAudioStore implements AudioStore {
  readonly objects = new Map<string, FakeObject>();
  readonly calls: Array<{ method: Method; key: string; ttlS?: number }> = [];
  private readonly failures = new Map<Method, 'unavailable' | 'full'>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Makes every later call of `method` fail until `clearFailures()`. */
  fail(method: Method, kind: 'unavailable' | 'full' = 'unavailable'): void {
    this.failures.set(method, kind);
  }

  clearFailures(): void {
    this.failures.clear();
  }

  reset(): void {
    this.objects.clear();
    this.calls.length = 0;
    this.failures.clear();
  }

  /** Puts an object directly, as if an upload through a presigned URL had succeeded. */
  put(key: string, body: Buffer | number, contentType: string | null = 'audio/mp4'): void {
    this.objects.set(key, { body: typeof body === 'number' ? Buffer.alloc(body) : body, contentType });
  }

  async presignPut(key: string, contentType: string, _sizeBytes: number, ttlS: number): Promise<PresignedPut> {
    this.record('presignPut', key, ttlS);
    return {
      url: this.url(key, 'put'),
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(this.now() + ttlS * 1000),
    };
  }

  async presignGet(key: string, ttlS: number): Promise<PresignedGet> {
    this.record('presignGet', key, ttlS);
    return { url: this.url(key, 'get'), expiresAt: new Date(this.now() + ttlS * 1000) };
  }

  async head(key: string): Promise<StoredObject | null> {
    this.record('head', key);
    const o = this.objects.get(key);
    return o ? { bytes: o.body.length, contentType: o.contentType } : null;
  }

  async delete(key: string): Promise<void> {
    this.record('delete', key);
    this.objects.delete(key);
  }

  async uploadStream(key: string, body: Readable, contentType: string): Promise<{ bytes: number }> {
    this.record('uploadStream', key);
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    const data = Buffer.concat(chunks);
    this.objects.set(key, { body: data, contentType });
    return { bytes: data.length };
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    this.record('copy', fromKey);
    const o = this.objects.get(fromKey);
    if (!o) throw new AudioStoreUnavailable('Audio store copy failed: NoSuchKey (404)');
    this.objects.set(toKey, { body: Buffer.from(o.body), contentType: o.contentType });
  }

  private record(method: Method, key: string, ttlS?: number): void {
    this.calls.push({ method, key, ...(ttlS !== undefined ? { ttlS } : {}) });
    const failure = this.failures.get(method);
    if (failure === 'full') throw new AudioStoreFull();
    if (failure === 'unavailable') throw new AudioStoreUnavailable();
  }

  private url(key: string, kind: 'put' | 'get'): string {
    return `https://fake-audio-store.test/${kind}/${encodeURIComponent(key)}?token=${randomUUID()}`;
  }
}
