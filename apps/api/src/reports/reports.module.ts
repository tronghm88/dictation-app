import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ReportScheduler } from './report-scheduler';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Evaluation reports (spec 001 US6): input, rule insights, rendering and triggers. */
@Module({
  imports: [AuthModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportScheduler],
  exports: [ReportsService],
})
export class ReportsModule {}
