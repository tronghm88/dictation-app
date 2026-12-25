/**
 * Learner setup command (spec 003 FR-050; was `seed:owner`).
 *
 *   npm run seed:user -w apps/api -- --email you@example.com
 *
 * Prompts twice for the password (input hidden), then creates an **active** learner or, when
 * the email exists, replaces the password and revokes all refresh tokens of that learner. The
 * status of an existing account is kept: approving a pending account goes through the audited
 * admin page (research R12). Needs DATABASE_URL only. The password is never printed or logged.
 */
import { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { readPasswordTwice } from '../common/cli/password-prompt';
import { LIBRARY_ACCOUNT_EMAIL } from '../common/db/lesson-access';
import { normalizeEmail } from './email';
import { hashPassword } from './password';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;

type SeedClient = Pick<PrismaClient, 'user' | 'refreshToken' | '$transaction'>;

/** Refuses the system library account's email (spec 004 contracts/setup-cli.md). */
export function refuseLibraryEmail(email: string): void {
  if (normalizeEmail(email) === LIBRARY_ACCOUNT_EMAIL) {
    throw new Error('This email belongs to the system library account and cannot be used');
  }
}

/** Checks the email and password rules shared by the setup commands (FR-003, FR-004). */
export function checkCredentials(email: string, password: string): string {
  const normalized = normalizeEmail(email);
  if (!EMAIL.test(normalized) || normalized.length > 320) throw new Error('Invalid email address');
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must have ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters`);
  }
  return normalized;
}

export async function seedUser(
  prisma: SeedClient,
  email: string,
  password: string,
): Promise<{ action: 'created' | 'updated'; userId: string }> {
  refuseLibraryEmail(email);
  const normalized = checkCredentials(email, password);
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing && existing.kind !== 'learner') throw new Error('This account is a system account and cannot be changed');
  // one password per account: an admin's is changed only by seed:admin, which ends admin sessions
  if (existing?.role === 'admin') throw new Error('This is an admin account: use seed:admin');
  const passwordHash = await hashPassword(password);
  if (existing) {
    await prisma.$transaction([
      prisma.user.update({ where: { id: existing.id }, data: { passwordHash, googleSub: null } }),
      prisma.refreshToken.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { action: 'updated', userId: existing.id };
  }
  const user = await prisma.user.create({
    data: { id: uuidv7(), email: normalized, passwordHash, status: 'active' },
  });
  return { action: 'created', userId: user.id };
}

export function parseEmailArg(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--email') return argv[i + 1];
    if (arg.startsWith('--email=')) return arg.slice('--email='.length);
  }
  return undefined;
}

async function main(): Promise<void> {
  const email = parseEmailArg(process.argv.slice(2));
  if (!email) throw new Error('Usage: npm run seed:user -w apps/api -- --email you@example.com');
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');
  refuseLibraryEmail(email); // before the password prompt

  const password = await readPasswordTwice();
  const prisma = new PrismaClient();
  try {
    const result = await seedUser(prisma, email, password);
    process.stdout.write(`${result.action} ${result.userId}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`seed:user failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
