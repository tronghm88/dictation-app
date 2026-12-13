import { AudioStoreFull, AudioStoreUnavailable, jobAudioKey, newAudioKey, uploadKey } from '../../src/audio/audio-store';
import { isNotFound, mapStoreError } from '../../src/audio/s3-audio-store';

const sdkError = (name: string, status?: number) =>
  Object.assign(new Error(name), { name, ...(status ? { $metadata: { httpStatusCode: status } } : {}) });

describe('audio store keys (004 research R10: opaque keys)', () => {
  it('playback keys are audio/{uuid}.m4a and unique', () => {
    const a = newAudioKey();
    expect(a).toMatch(/^audio\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.m4a$/);
    expect(newAudioKey()).not.toBe(a);
  });

  it('the playback key of a job is audio/{jobId}.m4a, the same on every call (security review M2)', () => {
    const jobId = '0193b6a0-1234-7abc-8def-000000000042';
    expect(jobAudioKey(jobId)).toBe(`audio/${jobId}.m4a`);
    expect(jobAudioKey(jobId.toUpperCase())).toBe(`audio/${jobId}.m4a`);
    expect(jobAudioKey(jobId)).toBe(jobAudioKey(jobId));
    // the ingest schema's AudioKey pattern accepts a v7 job id
    expect(jobAudioKey(jobId)).toMatch(/^audio\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.m4a$/);
    expect(() => jobAudioKey('../x')).toThrow();
  });

  it('upload keys are uploads/{userId}/{uuid} and need a user id', () => {
    const userId = '0193b6a0-0000-7000-8000-000000000001';
    expect(uploadKey(userId)).toMatch(new RegExp(`^uploads/${userId}/[0-9a-f-]{36}$`));
    expect(() => uploadKey('')).toThrow();
  });
});

describe('S3 error mapping', () => {
  it('maps size and quota refusals to AudioStoreFull', () => {
    expect(mapStoreError(sdkError('EntityTooLarge', 413), 'upload')).toBeInstanceOf(AudioStoreFull);
    expect(mapStoreError(sdkError('Error', 507), 'upload')).toBeInstanceOf(AudioStoreFull);
  });

  it('maps network errors, timeouts and 5xx to AudioStoreUnavailable with a short message', () => {
    const network = Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' });
    const mapped = mapStoreError(network, 'head');
    expect(mapped).toBeInstanceOf(AudioStoreUnavailable);
    expect(mapped.message).not.toContain('10.0.0.1');
    expect(mapStoreError(sdkError('TimeoutError'), 'head')).toBeInstanceOf(AudioStoreUnavailable);
    expect(mapStoreError(sdkError('InternalError', 503), 'copy')).toBeInstanceOf(AudioStoreUnavailable);
  });

  it('recognises a missing object', () => {
    expect(isNotFound(sdkError('NotFound', 404))).toBe(true);
    expect(isNotFound(sdkError('NoSuchKey'))).toBe(true);
    expect(isNotFound(sdkError('AccessDenied', 403))).toBe(false);
  });
});
