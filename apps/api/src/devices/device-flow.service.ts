import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';

/** No 0/O, 1/I: easy to read and type. 32 symbols → `byte % 32` has no bias. */
export const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const USER_CODE_LENGTH = 8;

export function generateUserCode(): string {
  return Array.from(randomBytes(USER_CODE_LENGTH), (b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join('');
}

export interface DeviceStartResult {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

const expired = () => new ProblemException(410, { code: 'expired_token', detail: 'The device code has expired' });

/** Device authorization flow (research R5, similar to RFC 8628). */
@Injectable()
export class DeviceFlowService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async start(deviceName: string): Promise<DeviceStartResult> {
    const { userCodeTtlS, pollIntervalS } = this.config.defaults.deviceAuth;
    const deviceCode = randomToken();
    for (let attempt = 0; ; attempt += 1) {
      const userCode = generateUserCode();
      try {
        await this.prisma.deviceAuthRequest.create({
          data: {
            id: uuidv7(),
            deviceCodeHash: sha256Hex(deviceCode),
            userCode,
            deviceName,
            expiresAt: new Date(Date.now() + userCodeTtlS * 1000),
          },
        });
        return {
          deviceCode,
          userCode,
          verificationUrl: `${this.config.webPublicUrl}/settings/workers`,
          expiresIn: userCodeTtlS,
          interval: pollIntervalS,
        };
      } catch (err) {
        // user code collision (unique index): try another code
        const collision = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
        if (!collision || attempt >= 4) throw err;
      }
    }
  }

  async confirm(userId: string, rawUserCode: string): Promise<void> {
    // spec 003 FR-035: a disabled (or pending) learner cannot link a new worker. The access token
    // may still be valid for up to 15 minutes after disable, so the status is read here.
    const owner = await this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (owner?.status !== 'active') {
      throw new ProblemException(403, { code: 'account_disabled', detail: 'This account cannot link a worker' });
    }
    const userCode = rawUserCode.replace(/[\s-]/g, '').toUpperCase();
    const req = await this.prisma.deviceAuthRequest.findUnique({ where: { userCode } });
    const notFound = new ProblemException(404, { code: 'unknown_user_code', detail: 'Unknown code' });
    if (!req) throw notFound;
    if (req.status === 'confirmed' && req.userId === userId) return; // repeated click
    if (req.status === 'expired' || (req.status === 'pending' && req.expiresAt <= new Date())) {
      await this.markExpired(req.id);
      throw expired();
    }
    if (req.status !== 'pending') throw notFound;

    const updated = await this.prisma.deviceAuthRequest.updateMany({
      where: { id: req.id, status: 'pending', expiresAt: { gt: new Date() } },
      data: { status: 'confirmed', userId },
    });
    if (updated.count !== 1) throw notFound;
  }

  /** 428 until confirmed; then the device token exactly once; 410 afterwards or when expired. */
  async token(deviceCode: string): Promise<{ deviceToken: string }> {
    const req = await this.prisma.deviceAuthRequest.findUnique({ where: { deviceCodeHash: sha256Hex(deviceCode) } });
    if (!req) throw new ProblemException(400, { code: 'invalid_device_code', detail: 'Unknown device code' });
    if (req.status === 'consumed') {
      throw new ProblemException(410, { code: 'token_already_issued', detail: 'The device token was already issued' });
    }
    if (req.status === 'expired' || req.expiresAt <= new Date()) {
      await this.markExpired(req.id);
      throw expired();
    }
    if (req.status === 'pending' || !req.userId) {
      throw new ProblemException(428, {
        code: 'authorization_pending',
        title: 'Authorization pending',
        detail: 'Waiting for the learner to confirm the code',
      });
    }

    const userId = req.userId;
    const deviceToken = randomToken();
    const issued = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.deviceAuthRequest.updateMany({
        where: { id: req.id, status: 'confirmed' },
        data: { status: 'consumed' },
      });
      if (consumed.count !== 1) return false;
      await userScoped(tx.device, userId).create({
        data: { id: uuidv7(), name: req.deviceName, tokenHash: sha256Hex(deviceToken) },
      });
      return true;
    });
    if (!issued) {
      throw new ProblemException(410, { code: 'token_already_issued', detail: 'The device token was already issued' });
    }
    return { deviceToken };
  }

  private async markExpired(id: string): Promise<void> {
    await this.prisma.deviceAuthRequest.updateMany({
      where: { id, status: { in: ['pending', 'confirmed'] } },
      data: { status: 'expired' },
    });
  }
}
