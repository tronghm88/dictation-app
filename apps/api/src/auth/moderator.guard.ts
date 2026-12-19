import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import type { LearnerRequest } from './jwt-auth.guard';

/**
 * Moderator routes (spec 005 research R1, R2). Use after `JwtAuthGuard`:
 * `@UseGuards(JwtAuthGuard, ModeratorGuard)`.
 *
 * - `404 not_found` when `LIBRARY_ENABLED` is false: moderators edit only what learners can see.
 * - `403 not_moderator` unless the account is an active learner with the role. The role and the
 *   status are read from the database on every request, never from the token, so a removal
 *   applies at the next request on every device (FR-003, FR-005).
 */
@Injectable()
export class ModeratorGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const userId = context.switchToHttp().getRequest<LearnerRequest>().user?.id;
    if (!userId) throw new ProblemException(401, { code: 'invalid_access_token' });
    if (!this.config.library.enabled) {
      throw new ProblemException(404, { code: 'not_found', detail: 'Not found' });
    }
    const viewer = await loadViewer(this.prisma, userId);
    if (!viewer.isModerator) {
      throw new ProblemException(403, {
        code: 'not_moderator',
        detail: 'This account does not have the moderator role.',
      });
    }
    return true;
  }
}
