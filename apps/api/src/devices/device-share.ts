/**
 * Operator command to mark the shared worker (spec 003 FR-040, contracts/setup-cli.md).
 *
 *   npm run device:share -w apps/api -- --list
 *   npm run device:share -w apps/api -- --id <device-uuid> [--off]
 *
 * Has effect only when SHARED_WORKER_ENABLED=true on the api. Needs DATABASE_URL only.
 */
import { PrismaClient } from '@prisma/client';
import { maskEmail } from '../auth/email';

type ShareClient = Pick<PrismaClient, 'device'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DeviceShareError extends Error {}

/** One line per not-revoked device: id, name, owner (masked), shared, last seen. */
export async function listDevices(prisma: ShareClient): Promise<string[]> {
  const devices = await prisma.device.findMany({
    where: { revokedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, isShared: true, lastSeenAt: true, user: { select: { email: true } } },
  });
  return devices.map((d) =>
    [
      d.id,
      d.name,
      maskEmail(d.user.email),
      d.isShared ? 'shared: yes' : 'shared: no',
      `last seen: ${d.lastSeenAt?.toISOString() ?? 'never'}`,
    ].join('  '),
  );
}

/** Marks (or unmarks) a not-revoked device as shared and returns the line to print. */
export async function setShared(prisma: ShareClient, id: string, shared: boolean): Promise<string> {
  const device = UUID.test(id)
    ? await prisma.device.findUnique({
        where: { id },
        select: { id: true, revokedAt: true, user: { select: { email: true } } },
      })
    : null;
  if (!device || device.revokedAt) throw new DeviceShareError('device not found or revoked');
  await prisma.device.update({ where: { id: device.id }, data: { isShared: shared } });
  return shared ? `shared ${device.id} (owner ${maskEmail(device.user.email)})` : `not shared ${device.id}`;
}

export function parseArgs(argv: string[]): { list: true } | { id: string; off: boolean } {
  if (argv.includes('--list')) return { list: true };
  const i = argv.indexOf('--id');
  const inline = argv.find((a) => a.startsWith('--id='))?.slice('--id='.length);
  const id = inline ?? (i >= 0 ? argv[i + 1] : undefined);
  if (!id)
    throw new DeviceShareError(
      'Usage: npm run device:share -w apps/api -- --list | --id <device-uuid> [--off]',
    );
  return { id, off: argv.includes('--off') };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL)
    throw new DeviceShareError('Missing required environment variable: DATABASE_URL');
  const prisma = new PrismaClient();
  try {
    const lines = 'list' in args ? await listDevices(prisma) : [await setShared(prisma, args.id, !args.off)];
    process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'no devices\n');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`device:share failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
