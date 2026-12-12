/**
 * Admin setup command (spec 003 FR-021). There is no admin sign-up page.
 *
 *   npm run seed:admin -w apps/api -- --email admin@example.com
 *
 * Prompts twice for the password (input hidden), then creates an admin or, when the email
 * exists, replaces the password and revokes all sessions of that admin. Needs DATABASE_URL
 * only. The password is never printed or logged.
 */
import { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { hashPassword } from '../auth/password';
import { checkCredentials, parseEmailArg } from '../auth/seed-user';
import { readPasswordTwice } from '../common/cli/password-prompt';

type SeedClient = Pick<PrismaClient, 'admin' | 'adminSession' | '$transaction'>;

export async function seedAdmin(
  prisma: SeedClient,
  email: string,
  password: string,
): Promise<{ action: 'created' | 'updated'; adminId: string }> {
  const normalized = checkCredentials(email, password);
  const passwordHash = await hashPassword(password);
  const existing = await prisma.admin.findUnique({ where: { email: normalized } });
  if (existing) {
    await prisma.$transaction([
      prisma.admin.update({ where: { id: existing.id }, data: { passwordHash } }),
      prisma.adminSession.updateMany({
        where: { adminId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { action: 'updated', adminId: existing.id };
  }
  const admin = await prisma.admin.create({ data: { id: uuidv7(), email: normalized, passwordHash } });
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
