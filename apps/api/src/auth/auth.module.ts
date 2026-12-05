import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginRateLimiter } from './login-rate-limiter';

@Module({
  controllers: [AuthController],
  providers: [AuthService, LoginRateLimiter, JwtAuthGuard],
  exports: [JwtAuthGuard],
})
export class AuthModule {}
