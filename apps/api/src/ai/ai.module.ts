import { Module } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { AI_STRUCTURED_PROVIDER } from './provider';
import { createAiProvider } from './provider-factory';

@Module({
  providers: [
    {
      provide: AI_STRUCTURED_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createAiProvider(config.ai),
    },
  ],
  exports: [AI_STRUCTURED_PROVIDER],
})
export class AiModule {}
