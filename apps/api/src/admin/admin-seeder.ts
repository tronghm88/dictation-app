import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { endDeviceAccess } from './end-device-access';

/**
 * Makes the account of `ADMIN_EMAIL` an admin when the api starts, so a deployment needs no setup
 * command (fast 20261225-074000). A new account has no password: the admin signs in with Google,
 * or the operator sets a password with `seed:admin`. An existing account keeps its learning data
 * but loses its password, Google link, sessions and unflagged workers, because anyone may have
 * created it. An account that is already an admin is never changed.
 */
@Injectable()
export class AdminSeeder implements OnModuleInit {
  private readonly log = new Logger(AdminSeeder.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    const email = this.config.adminEmail;
    if (!email) return;
    // skipDuplicates: two api instances may start at the same time
    const created = await this.prisma.user.createMany({
      data: [{ id: uuidv7(), email, passwordHash: '!', status: 'active', role: 'admin' }],
      skipDuplicates: true,
    });
    if (created.count) {
      this.log.log('Admin account created from ADMIN_EMAIL');
      return;
    }
    const where = { email, kind: 'learner' as const, role: { not: 'admin' as const } };
    const existing = await this.prisma.user.findFirst({ where, select: { id: true } });
    if (!existing) return;
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where,
        data: { role: 'admin', status: 'active', passwordHash: '!', googleSub: null },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      ...endDeviceAccess(this.prisma, existing.id),
    ]);
    this.log.warn(
      'The account of ADMIN_EMAIL is now an admin. Its password was removed: use Google or seed:admin.',
    );
  }
}
