import { Controller, Get, UseGuards } from '@nestjs/common';
import { AdminSessionGuard } from '../admin/admin-session.guard';
import { type DashboardWarning, DashboardService } from './dashboard.service';

/** Dashboard banners (spec 006 FR-036, FR-037, contracts/admin-api.md). Admin session only. */
@Controller('admin/dashboard')
@UseGuards(AdminSessionGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('warnings')
  async warnings(): Promise<{ items: DashboardWarning[] }> {
    return { items: await this.dashboard.warnings() };
  }
}
