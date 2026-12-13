import { Logger, Module } from '@nestjs/common';
import { ProblemException } from '../common/http/problem';
import { type AudioConfig, loadAudioConfig } from './audio.config';
import { AUDIO_STORE, type AudioStore } from './audio-store';
import { S3AudioStore } from './s3-audio-store';

/** Injection token of the loaded `AudioConfig` (no secret is ever printed from it). */
export const AUDIO_CONFIG = Symbol('AUDIO_CONFIG');

const notConfigured = (): ProblemException =>
  new ProblemException(503, {
    code: 'audio_store_not_configured',
    detail: 'Audio lessons are not available: the audio store is not configured.',
  });

/** Used when the store settings are missing: every call answers 503; YouTube lessons keep working. */
export class NotConfiguredAudioStore implements AudioStore {
  presignPut(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  presignGet(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  head(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  delete(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  uploadStream(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  copy(): Promise<never> {
    return Promise.reject(notConfigured());
  }
  list(): Promise<never> {
    return Promise.reject(notConfigured());
  }
}

/** The private audio store (spec 002 research R3). Modules that need it import AudioModule. */
@Module({
  providers: [
    { provide: AUDIO_CONFIG, useFactory: (): AudioConfig => loadAudioConfig(process.env) },
    {
      provide: AUDIO_STORE,
      inject: [AUDIO_CONFIG],
      useFactory: (config: AudioConfig): AudioStore => {
        if (config.configured) return new S3AudioStore(config);
        new Logger('AudioModule').warn(
          `Audio store not configured (missing ${config.missing.join(', ')}); audio endpoints answer 503`,
        );
        return new NotConfiguredAudioStore();
      },
    },
  ],
  exports: [AUDIO_CONFIG, AUDIO_STORE],
})
export class AudioModule {}
