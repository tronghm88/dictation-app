/**
 * Admin setup command (spec 003 FR-021). There is no admin sign-up page.
 *
 *   npm run seed:admin -w apps/api -- --email admin@example.com
 *
 * Prompts twice for the password (input hidden), then creates an admin account or, when the email
 * has an account, makes that account an admin with this password. The account keeps its learning
 * data; its Google link and all its sessions end, and, when it was not an admin, so do the workers
 * paired to it that the operator has not flagged. Needs DATABASE_URL only. The password is never
 * printed or logged.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { hashPassword } from '../auth/password';
import { checkCredentials, parseEmailArg, refuseLibraryEmail } from '../auth/seed-user';
import { readPasswordTwice } from '../common/cli/password-prompt';
import { endDeviceAccess } from './end-device-access';

type SeedClient = Pick<
  PrismaClient,
  'user' | 'refreshToken' | 'adminSession' | 'device' | 'deviceAuthRequest' | '$transaction'
>;

export async function seedAdmin(
  prisma: SeedClient,
  email: string,
  password: string,
): Promise<{ action: 'created' | 'updated'; adminId: string }> {
  refuseLibraryEmail(email);
  const normalized = checkCredentials(email, password);
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing && existing.kind !== 'learner') throw new Error('This account is a system account and cannot be changed');
  const passwordHash = await hashPassword(password);
  const data = { passwordHash, role: 'admin' as const, status: 'active' as const, googleSub: null };
  if (existing) {
    const revoked = { revokedAt: new Date() };
    const changes: Prisma.PrismaPromise<unknown>[] = [
      prisma.user.update({ where: { id: existing.id }, data }),
      prisma.refreshToken.updateMany({ where: { userId: existing.id, revokedAt: null }, data: revoked }),
      prisma.adminSession.updateMany({ where: { adminId: existing.id, revokedAt: null }, data: revoked }),
    ];
    // only when the account becomes admin: a password reset keeps the admin's own workers
    if (existing.role !== 'admin') changes.push(...endDeviceAccess(prisma, existing.id));
    await prisma.$transaction(changes);
    return { action: 'updated', adminId: existing.id };
  }
  const admin = await prisma.user.create({ data: { id: uuidv7(), email: normalized, ...data } });
  return { action: 'created', adminId: admin.id };
}

async function main(): Promise<void> {
  const email = parseEmailArg(process.argv.slice(2));
  if (!email) throw new Error('Usage: npm run seed:admin -w apps/api -- --email admin@example.com');
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');

  const password = await readPasswordTwice();
  const prisma = new PrismaClient();
  try {
    const result = await seedAdmin(prisma, email, password);
    process.stdout.write(`${result.action} ${result.adminId}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`seed:admin failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
