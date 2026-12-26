import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AiUsageModule } from '../ai-usage/ai-usage.module';
import { AuditModule } from '../audit/audit.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { PlaylistImportsController } from './playlist-imports.controller';
import { PlaylistImportsService } from './playlist-imports.service';

/**
 * Playlist and channel imports and the Dashboard warnings (spec 006 Story 3). Imports AdminModule
 * for the admin session guard. The claim-time queue rules live in `playlist-queue.ts` (plain
 * functions used by JobsModule inside its transactions).
 */
@Module({
  imports: [AdminModule, AuditModule, AiUsageModule],
  controllers: [PlaylistImportsController, DashboardController],
  providers: [PlaylistImportsService, DashboardService],
})
export class PlaylistImportsModule {}
