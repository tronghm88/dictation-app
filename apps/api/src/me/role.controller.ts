import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';

/** `MyRole` of packages/contracts/openapi.yaml. */
export interface MyRoleDto {
  isModerator: boolean;
}

/**
 * Whether the signed-in learner is a moderator now (spec 005 FR-003, research R1). Read from the
 * database on every request, never from the token; the web shows the moderator tools from it.
 * `false` while `LIBRARY_ENABLED` is off: the moderator routes answer 404 then, so the tools are
 * hidden (research R2).
 */
@Controller('me/role')
@UseGuards(JwtAuthGuard)
export class RoleController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async get(@CurrentUserId() userId: string): Promise<MyRoleDto> {
    if (!this.config.library.enabled) return { isModerator: false };
    const viewer = await loadViewer(this.prisma, userId);
    return { isModerator: viewer.isModerator };
  }
}
