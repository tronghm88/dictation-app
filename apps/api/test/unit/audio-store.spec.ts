import { AudioStoreFull, AudioStoreUnavailable, newAudioKey, uploadKey } from '../../src/audio/audio-store';
import { isNotFound, mapStoreError } from '../../src/audio/s3-audio-store';

const sdkError = (name: string, status?: number) =>
  Object.assign(new Error(name), { name, ...(status ? { $metadata: { httpStatusCode: status } } : {}) });

describe('audio store keys (004 research R10: opaque keys)', () => {
  it('playback keys are audio/{uuid}.m4a and unique', () => {
    const a = newAudioKey();
    expect(a).toMatch(/^audio\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.m4a$/);
    expect(newAudioKey()).not.toBe(a);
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
