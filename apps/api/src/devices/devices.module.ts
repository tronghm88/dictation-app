import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceFlowController } from './device-flow.controller';
import { DeviceFlowService } from './device-flow.service';
import { DevicesController } from './devices.controller';
import { IngestDeviceGuard } from './ingest-device.guard';
import { IngestPingController } from './ingest-ping.controller';

@Module({
  imports: [AuthModule],
  controllers: [DeviceFlowController, DevicesController, IngestPingController],
  providers: [DeviceFlowService, IngestDeviceGuard],
  exports: [IngestDeviceGuard],
})
export class DevicesModule {}
