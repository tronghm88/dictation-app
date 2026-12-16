import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

/** Settings (spec 001 US6, FR-066c: the learner's language). */
@Module({ imports: [AuthModule], controllers: [SettingsController], providers: [SettingsService] })
export class SettingsModule {}
