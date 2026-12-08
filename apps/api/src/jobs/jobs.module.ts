import { Module } from '@nestjs/common';
import { JobStatusService } from './job-status.service';
import { JobsReaper } from './jobs-reaper';
import { JobsService } from './jobs.service';

@Module({
  providers: [JobsService, JobStatusService, JobsReaper],
  exports: [JobsService],
})
export class JobsModule {}
