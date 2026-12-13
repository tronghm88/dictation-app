import { inspect } from 'node:util';
import { loadAudioConfig } from '../../src/audio/audio.config';
import { ConfigError } from '../../src/common/config/config';

// Test-only values; not real credentials.
const KEY_ID = 'test-access-key-id-AKIA000';
const SECRET = 'test-secret-access-key-do-not-log-0123456789';
const full = {
  AUDIO_STORE_ENDPOINT: 'https://store.example.test/storage/v1/s3',
  AUDIO_STORE_REGION: 'ap-southeast-1',
  AUDIO_STORE_BUCKET: 'lesson-audio',
  AUDIO_STORE_ACCESS_KEY_ID: KEY_ID,
  AUDIO_STORE_SECRET_ACCESS_KEY: SECRET,
};

describe('loadAudioConfig (spec 002 T005)', () => {
  it('is not configured when no variable is set, and names the missing ones', () => {
    const c = loadAudioConfig({});
    expect(c.configured).toBe(false);
    if (c.configured) throw new Error('unreachable');
    expect(c.missing).toEqual([
      'AUDIO_STORE_ENDPOINT',
      'AUDIO_STORE_REGION',
      'AUDIO_STORE_BUCKET',
      'AUDIO_STORE_ACCESS_KEY_ID',
      'AUDIO_STORE_SECRET_ACCESS_KEY',
    ]);
  });

  it.each(Object.keys(full))('is not configured when %s is missing or blank', (name) => {
    expect(loadAudioConfig({ ...full, [name]: undefined }).configured).toBe(false);
    expect(loadAudioConfig({ ...full, [name]: '   ' }).configured).toBe(false);
  });

  it('gives a typed config for a valid environment (path style on by default)', () => {
    const c = loadAudioConfig(full);
    if (!c.configured) throw new Error('expected a configured store');
    expect(c).toMatchObject({
      endpoint: full.AUDIO_STORE_ENDPOINT,
      region: 'ap-southeast-1',
      bucket: 'lesson-audio',
      forcePathStyle: true,
    });
    expect(c.credentials).toEqual({ accessKeyId: KEY_ID, secretAccessKey: SECRET });
    expect(loadAudioConfig({ ...full, AUDIO_STORE_FORCE_PATH_STYLE: 'false' })).toMatchObject({ forcePathStyle: false });
  });

  it('stops start-up on an invalid value, naming the variable only', () => {
    expect(() => loadAudioConfig({ ...full, AUDIO_STORE_FORCE_PATH_STYLE: 'maybe' })).toThrow(ConfigError);
    expect(() => loadAudioConfig({ ...full, AUDIO_STORE_ENDPOINT: 'store.example.test' })).toThrow(/AUDIO_STORE_ENDPOINT/);
    try {
      loadAudioConfig({ ...full, AUDIO_STORE_FORCE_PATH_STYLE: 'maybe' });
    } catch (e) {
      expect((e as Error).message).not.toContain('maybe');
      expect((e as Error).message).not.toContain(SECRET);
    }
  });

  it('never shows the credentials in toString, JSON or log output', () => {
    const c = loadAudioConfig(full);
    const outputs = [String(c), `${c}`, JSON.stringify(c), inspect(c), inspect(c, { showHidden: false, depth: 5 })];
    for (const out of outputs) {
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain(KEY_ID);
    }
    expect(String(c)).toContain('lesson-audio');
    expect(Object.keys(c)).not.toContain('credentials');
  });
});
