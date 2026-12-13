import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminLibraryController } from './admin-library.controller';
import { AdminLibraryService } from './admin-library.service';
import { AdminSessionGuard } from './admin-session.guard';
import { AdminSessionsReaper } from './admin-sessions-reaper';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/**
 * Admin area (spec 003 US3–US7) under /api/admin. Imports AuthModule only for the shared
 * LoginRateLimiter; AuthModule never imports this module.
 */
@Module({
  imports: [AuditModule, AuthModule, AudioModule],
  controllers: [AdminAuthController, AdminUsersController, AdminLibraryController],
  providers: [AdminAuthService, AdminSessionGuard, AdminUsersService, AdminSessionsReaper, AdminLibraryService],
})
export class AdminModule {}
