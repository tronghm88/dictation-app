/**
 * Operator command to let a worker serve the master library (spec 004 research R11,
 * contracts/setup-cli.md). Such a device may push folder imports to the library account and
 * claims library jobs (admin YouTube links) besides its own account's jobs.
 *
 *   npm run device:library -w apps/api -- --list
 *   npm run device:library -w apps/api -- --id <device-uuid> [--off]
 *
 * Needs DATABASE_URL only. Each change writes one audit row (actor `cli`, no admin id).
 */
import { type Prisma, PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail } from '../audit/audit.service';
import { maskEmail } from '../auth/email';

type LibraryClient = Pick<PrismaClient, 'device' | 'auditEvent' | '$transaction'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DeviceLibraryError extends Error {}

/** One line per not-revoked device: id, name, owner (masked), shared, library, last seen. */
export async function listDevices(prisma: Pick<PrismaClient, 'device'>): Promise<string[]> {
  const devices = await prisma.device.findMany({
    where: { revokedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      isShared: true,
      servesLibrary: true,
      lastSeenAt: true,
      user: { select: { email: true } },
    },
  });
  return devices.map((d) =>
    [
      d.id,
      d.name,
      maskEmail(d.user.email),
      d.isShared ? 'shared: yes' : 'shared: no',
      d.servesLibrary ? 'library: yes' : 'library: no',
      `last seen: ${d.lastSeenAt?.toISOString() ?? 'never'}`,
    ].join('  '),
  );
}

/** Sets or clears `serves_library` on a not-revoked device, writes the audit row, returns the line to print. */
export async function setServesLibrary(prisma: LibraryClient, id: string, on: boolean): Promise<string> {
  const device = UUID.test(id)
    ? await prisma.device.findUnique({
        where: { id },
        select: { id: true, userId: true, revokedAt: true, user: { select: { email: true } } },
      })
    : null;
  if (!device || device.revokedAt) throw new DeviceLibraryError('device not found or revoked');
  await prisma.$transaction([
    prisma.device.update({ where: { id: device.id }, data: { servesLibrary: on } }),
    prisma.auditEvent.create({
      data: {
        id: uuidv7(),
        kind: 'device_library',
        outcome: on ? 'on' : 'off',
        targetUserId: device.userId,
        targetEmailMasked: maskEmail(device.user.email),
        detail: auditDetail.deviceLibrary(device.id, on) as Prisma.InputJsonObject,
      },
    }),
  ]);
  return on ? `library on ${device.id}` : `library off ${device.id}`;
}

export function parseArgs(argv: string[]): { list: true } | { id: string; off: boolean } {
  if (argv.includes('--list')) return { list: true };
  const i = argv.indexOf('--id');
  const inline = argv.find((a) => a.startsWith('--id='))?.slice('--id='.length);
  const id = inline ?? (i >= 0 ? argv[i + 1] : undefined);
  if (!id) {
    throw new DeviceLibraryError('Usage: npm run device:library -w apps/api -- --list | --id <device-uuid> [--off]');
  }
  return { id, off: argv.includes('--off') };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new DeviceLibraryError('Missing required environment variable: DATABASE_URL');
  const prisma = new PrismaClient();
  try {
    const lines = 'list' in args ? await listDevices(prisma) : [await setServesLibrary(prisma, args.id, !args.off)];
    process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'no devices\n');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`device:library failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
