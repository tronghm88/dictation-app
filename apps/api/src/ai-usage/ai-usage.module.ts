import { Module } from '@nestjs/common';
import { AiUsageService } from './ai-usage.service';

/** The gate of every online AI call (spec 013). Each feature with online AI imports this. */
@Module({ providers: [AiUsageService], exports: [AiUsageService] })
export class AiUsageModule {}
