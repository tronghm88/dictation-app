import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { loadViewer } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';

/** `MyRole` of packages/contracts/openapi.yaml. */
export interface MyRoleDto {
  isModerator: boolean;
}

/**
 * Whether the signed-in learner is a moderator now (spec 005 FR-003, research R1). Read from the
 * database on every request, never from the token; the web shows the moderator tools from it.
 */
@Controller('me/role')
@UseGuards(JwtAuthGuard)
export class RoleController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async get(@CurrentUserId() userId: string): Promise<MyRoleDto> {
    const viewer = await loadViewer(this.prisma, userId);
    return { isModerator: viewer.isModerator };
  }
}
