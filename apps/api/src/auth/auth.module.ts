import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';
import { ModeratorGuard } from './moderator.guard';
import { SignupRateLimiter } from './signup-rate-limiter';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [AuthService, LoginRateLimiter, SignupRateLimiter, JwtAuthGuard, ModeratorGuard],
  exports: [JwtAuthGuard, ModeratorGuard, LoginRateLimiter],
})
export class AuthModule {}
