import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { JobsModule } from '../jobs/jobs.module';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';
import { IngestController } from './ingest.controller';
import { IngestService } from './ingest.service';

@Module({
  imports: [DevicesModule, JobsModule],
  controllers: [IngestController],
  providers: [IngestService, IngestRateLimitGuard],
})
export class IngestModule {}
