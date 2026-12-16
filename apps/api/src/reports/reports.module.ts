import { Module } from '@nestjs/common';
import { ReportsService } from './reports.service';

/** Evaluation reports (spec 001 US6): input, rule insights, rendering and triggers. */
@Module({ providers: [ReportsService], exports: [ReportsService] })
export class ReportsModule {}
