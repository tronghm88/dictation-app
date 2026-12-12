import { Module } from '@nestjs/common';
import { AuditService } from './audit.service';

/** Own module so both AuthModule and AdminModule can use it without importing each other. */
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
