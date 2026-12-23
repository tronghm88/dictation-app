import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuditModule } from '../audit/audit.module';
import { DevicesModule } from '../devices/devices.module';
import { JobsModule } from '../jobs/jobs.module';
import { AudioIngestController } from './audio-ingest.controller';
import { AudioIngestService } from './audio-ingest.service';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';
import { IngestController } from './ingest.controller';
import { IngestService } from './ingest.service';
import { LibraryCategoriesController } from './library-categories.controller';

@Module({
  imports: [DevicesModule, JobsModule, AudioModule, AuditModule],
  controllers: [IngestController, AudioIngestController, LibraryCategoriesController],
  providers: [IngestService, IngestRateLimitGuard, AudioIngestService],
})
export class IngestModule {}
