import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AdminSessionsService } from './admin-sessions.service';

/** Apart from AdminModule, so AuthModule can use it without a module cycle. */
@Module({
  imports: [AuditModule],
  providers: [AdminSessionsService],
  exports: [AdminSessionsService],
})
export class AdminSessionsModule {}
