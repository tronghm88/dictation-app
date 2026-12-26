import { Module } from '@nestjs/common';
import { AiUsageModule } from '../ai-usage/ai-usage.module';
import { AiModule } from '../ai/ai.module';
import { AiStepService } from './ai-step.service';

/** AI step of the reports (spec 001 US6, FR-066b to FR-069). */
@Module({ imports: [AiModule, AiUsageModule], providers: [AiStepService] })
export class AiStepModule {}
