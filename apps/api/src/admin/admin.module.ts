import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminSessionGuard } from './admin-session.guard';
import { AdminSessionsReaper } from './admin-sessions-reaper';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/**
 * Admin area (spec 003 US3–US7) under /api/admin. Imports AuthModule only for the shared
 * LoginRateLimiter; AuthModule never imports this module.
 */
@Module({
  imports: [AuditModule, AuthModule],
  controllers: [AdminAuthController, AdminUsersController],
  providers: [AdminAuthService, AdminSessionGuard, AdminUsersService, AdminSessionsReaper],
})
export class AdminModule {}
