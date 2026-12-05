/**
 * Owner seed command (research R5: no public sign-up).
 *
 *   npm run seed:owner -w apps/api -- --email you@example.com
 *
 * Prompts twice for the password (input hidden), then creates the owner user or, when the
 * email exists, replaces the password and revokes all refresh tokens of that user.
 * Needs DATABASE_URL only. The password is never printed or logged.
 */
import { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { hashPassword } from './password';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;

type SeedClient = Pick<PrismaClient, 'user' | 'refreshToken' | '$transaction'>;

export async function seedOwner(
  prisma: SeedClient,
  email: string,
  password: string,
): Promise<{ action: 'created' | 'updated'; userId: string }> {
  const normalized = email.trim();
  if (!EMAIL.test(normalized)) throw new Error('Invalid email address');
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must have ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters`);
  }
  const passwordHash = await hashPassword(password);
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing) {
    await prisma.$transaction([
      prisma.user.update({ where: { id: existing.id }, data: { passwordHash } }),
      prisma.refreshToken.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { action: 'updated', userId: existing.id };
  }
  const user = await prisma.user.create({ data: { id: uuidv7(), email: normalized, passwordHash } });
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

/** Reads one line from a TTY without echoing it. */
function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  return new Promise((resolve, reject) => {
    process.stdout.write(question);
    let value = '';
    const finish = (err?: Error) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish();
        if (ch === '\u0003') return finish(new Error('Cancelled'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** Non-interactive use (piped stdin): first line = password, second line = confirmation. */
async function readPipedLines(): Promise<string[]> {
  let data = '';
  for await (const chunk of process.stdin) data += String(chunk);
  return data.split(/\r?\n/);
}

async function main(): Promise<void> {
  const email = parseEmailArg(process.argv.slice(2));
  if (!email) throw new Error('Usage: npm run seed:owner -w apps/api -- --email you@example.com');
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');

  let password: string;
  let confirm: string;
  if (process.stdin.isTTY) {
    password = await promptHidden('Password: ');
    confirm = await promptHidden('Repeat password: ');
  } else {
    const lines = await readPipedLines();
    password = lines[0] ?? '';
    confirm = lines[1] ?? '';
  }
  if (password !== confirm) throw new Error('Passwords do not match');

  const prisma = new PrismaClient();
  try {
    const result = await seedOwner(prisma, email, password);
    process.stdout.write(`Owner ${result.action}: ${email.trim()}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`seed:owner failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
