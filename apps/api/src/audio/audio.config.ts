/**
 * Settings of the private audio store (spec 002 research R3, data-model §4). They come from
 * environment variables only. When one of the five required values is missing the store is
 * "not configured": audio endpoints answer `503 audio_store_not_configured` and YouTube lessons
 * keep working. An invalid value stops start-up, like every other setting (FR-030).
 *
 * The credentials are never logged: they are non-enumerable (not in `JSON.stringify` or
 * `util.inspect`/console output) and `toString()` shows only the endpoint and the bucket.
 */
import { inspect } from 'node:util';
import { ConfigError } from '../common/config/config';

export const AUDIO_STORE_ENV = [
  'AUDIO_STORE_ENDPOINT',
  'AUDIO_STORE_REGION',
  'AUDIO_STORE_BUCKET',
  'AUDIO_STORE_ACCESS_KEY_ID',
  'AUDIO_STORE_SECRET_ACCESS_KEY',
] as const;

export interface AudioStoreCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export interface ConfiguredAudioConfig {
  readonly configured: true;
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly forcePathStyle: boolean;
  /** Non-enumerable: never serialised or printed. */
  readonly credentials: AudioStoreCredentials;
}

export interface UnconfiguredAudioConfig {
  readonly configured: false;
  /** Names of the missing variables (never values). */
  readonly missing: readonly string[];
}

export type AudioConfig = ConfiguredAudioConfig | UnconfiguredAudioConfig;

type Env = Record<string, string | undefined>;

export function loadAudioConfig(env: Env = process.env): AudioConfig {
  const str = (name: string): string | undefined => {
    const v = env[name];
    return v === undefined || v.trim() === '' ? undefined : v.trim();
  };

  const invalid: string[] = [];
  const pathStyleRaw = str('AUDIO_STORE_FORCE_PATH_STYLE')?.toLowerCase();
  let forcePathStyle = true;
  if (pathStyleRaw !== undefined) {
    if (pathStyleRaw === 'true' || pathStyleRaw === '1') forcePathStyle = true;
    else if (pathStyleRaw === 'false' || pathStyleRaw === '0') forcePathStyle = false;
    else invalid.push('AUDIO_STORE_FORCE_PATH_STYLE (true|false)');
  }
  const endpoint = str('AUDIO_STORE_ENDPOINT');
  if (endpoint !== undefined && !/^https?:\/\/\S+$/.test(endpoint)) invalid.push('AUDIO_STORE_ENDPOINT (http or https URL)');
  if (invalid.length) throw new ConfigError([], invalid);

  const missing = AUDIO_STORE_ENV.filter((name) => str(name) === undefined);
  if (missing.length) return Object.freeze({ configured: false as const, missing: Object.freeze([...missing]) });

  const config = {
    configured: true as const,
    endpoint: endpoint!,
    region: str('AUDIO_STORE_REGION')!,
    bucket: str('AUDIO_STORE_BUCKET')!,
    forcePathStyle,
  };
  const credentials: AudioStoreCredentials = Object.freeze({
    accessKeyId: str('AUDIO_STORE_ACCESS_KEY_ID')!,
    secretAccessKey: str('AUDIO_STORE_SECRET_ACCESS_KEY')!,
  });
  const describe = `AudioConfig(endpoint=${config.endpoint}, bucket=${config.bucket}, credentials=[hidden])`;
  Object.defineProperties(config, {
    credentials: { value: credentials, enumerable: false },
    toString: { value: () => describe, enumerable: false },
    [inspect.custom]: { value: () => describe, enumerable: false },
  });
  return Object.freeze(config) as ConfiguredAudioConfig;
}
