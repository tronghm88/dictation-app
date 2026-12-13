import { Global, Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../time/clock';
import { loadConfig } from './config';

/** Injection token for the validated `AppConfig`. */
export const APP_CONFIG = Symbol('APP_CONFIG');

@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    // spec 004: the quota day and the worker cap day; tests replace it (createTestApp `clock`)
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [APP_CONFIG, CLOCK],
})
export class ConfigModule {}
