import { Controller, Get, UseGuards } from '@nestjs/common';
import { type AdminJobQueue, AdminJobsService } from './admin-jobs.service';
import { AdminSessionGuard } from './admin-session.guard';

/** The worker job queue, read-only (fast change 20261225-073446). Admin session only. */
@Controller('admin/jobs')
@UseGuards(AdminSessionGuard)
export class AdminJobsController {
  constructor(private readonly jobs: AdminJobsService) {}

  @Get()
  queue(): Promise<AdminJobQueue> {
    return this.jobs.queue();
  }
}
