import { Module } from '@nestjs/common';
import { AdminSessionsModule } from '../admin/admin-sessions.module';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleVerifier } from './google-verifier';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { ModeratorGuard } from './moderator.guard';
import { SignupRateLimiter } from './signup-rate-limiter';

@Module({
  imports: [AuditModule, AdminSessionsModule],
  controllers: [AuthController],
  providers: [AuthService, GoogleVerifier, LoginRateLimiter, SignupRateLimiter, JwtAuthGuard, ModeratorGuard],
  exports: [JwtAuthGuard, ModeratorGuard, LoginRateLimiter],
})
export class AuthModule {}
