import type { PrismaClient } from '@prisma/client';

/**
 * For an account that becomes an admin: ends the workers paired to it and any pairing still open,
 * because someone else may have paired them (fast 20261225-074000). Workers the operator marked as
 * shared or library ones stay: only the server's command line can set those flags.
 */
export function endDeviceAccess(prisma: Pick<PrismaClient, 'device' | 'deviceAuthRequest'>, userId: string) {
  return [
    prisma.device.updateMany({
      where: { userId, revokedAt: null, isShared: false, servesLibrary: false },
      data: { revokedAt: new Date() },
    }),
    prisma.deviceAuthRequest.updateMany({
      where: { userId, status: { in: ['pending', 'confirmed'] } },
      data: { status: 'expired' },
    }),
  ] as const;
}
