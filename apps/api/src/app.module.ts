import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { ConfigModule } from './common/config/config.module';
import { PrismaModule } from './common/db/prisma.service';
import { DevicesModule } from './devices/devices.module';
import { HealthController } from './health.controller';

@Module({
  imports: [ConfigModule, PrismaModule, AuthModule, DevicesModule],
  controllers: [HealthController],
})
export class AppModule {}
