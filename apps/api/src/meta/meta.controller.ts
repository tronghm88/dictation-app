import { Controller, Get, Header, Inject } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';

/** Public switches the web app needs (spec 003 R1). No other data. */
@Controller('meta')
export class MetaController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  meta(): { signupEnabled: boolean; sharedWorkerEnabled: boolean; googleClientId: string | null } {
    return {
      signupEnabled: this.config.signup.enabled,
      sharedWorkerEnabled: this.config.sharedWorker.enabled,
      googleClientId: this.config.google.clientId,
    };
  }
}
