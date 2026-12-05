import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeviceDto {
  id: string;
  name: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

/** Registered workers of the signed-in learner (FR-002). */
@Controller('devices')
@UseGuards(JwtAuthGuard)
export class DevicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUserId() userId: string): Promise<DeviceDto[]> {
    const rows = await userScoped(this.prisma.device, userId).findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, lastSeenAt: true, revokedAt: true },
    });
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      revokedAt: d.revokedAt?.toISOString() ?? null,
    }));
  }

  /** Idempotent: revoking an already revoked device returns 204 too. */
  @Post(':id/revoke')
  @HttpCode(204)
  async revoke(@CurrentUserId() userId: string, @Param('id') id: string): Promise<void> {
    const notFound = new ProblemException(404, { code: 'device_not_found', detail: 'Device not found' });
    if (!UUID.test(id)) throw notFound;
    const devices = userScoped(this.prisma.device, userId);
    const device = await devices.findFirst({ where: { id }, select: { id: true } });
    if (!device) throw notFound;
    await devices.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}
