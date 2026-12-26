import { readFileSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/** Spec 013 T010: the `ai_usage` migration (data-model.md). */
describe('migration ai_usage', () => {
  const prisma = testPrisma();
  const sql = readFileSync(
    path.resolve(__dirname, '../../prisma/migrations/20261227100000_ai_usage/migration.sql'),
    'utf8',
  );

  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  const run = async (from: string, to: string) => {
    for (const statement of sql.slice(sql.indexOf(from), sql.indexOf(to)).split(/;\s*\n/)) {
      const text = statement.replace(/^\s*--.*$/gm, '').trim();
      if (text) await prisma.$executeRawUnsafe(text);
    }
  };
  const aiEnabled = async (id: string) => {
    const [row] = await prisma.$queryRaw<Array<{ ai_enabled: boolean }>>`SELECT ai_enabled FROM users WHERE id = ${id}::uuid`;
    return row?.ai_enabled;
  };
  const insertUser = async (email: string) => {
    const id = uuidv7();
    await prisma.$executeRaw`INSERT INTO users (id, email, password_hash) VALUES (${id}::uuid, ${email}, 'x')`;
    return id;
  };

  it('keeps AI for the accounts that exist and starts every later account without it (FR-035)', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE users DROP COLUMN ai_enabled');
    const before = await insertUser('old@example.com');
    await run('-- AI access', '-- end of AI access');
    const after = await insertUser('new@example.com');

    expect(await aiEnabled(before)).toBe(true);
    expect(await aiEnabled(after)).toBe(false);
  });

  it('keeps the calls of a removed account without the account, and drops its limits (FR-016)', async () => {
    const { id: userId } = await createUser();
    await prisma.aiCall.create({
      data: {
        id: uuidv7(),
        userId,
        origin: 'user',
        feature: 'report_comments',
        useId: uuidv7(),
        provider: 'openai',
        requestedModel: 'm',
        result: 'ok',
        day: new Date('2026-12-27T00:00:00.000Z'),
      },
    });
    await prisma.aiUserLimit.create({ data: { userId, key: 'all_calls', value: 5 } });
    await prisma.aiLimitDay.create({ data: { userId, key: 'all_calls', day: new Date('2026-12-27T00:00:00.000Z') } });

    await prisma.user.delete({ where: { id: userId } });

    expect(await prisma.aiCall.findMany({ select: { userId: true, origin: true } })).toEqual([{ userId: null, origin: 'user' }]);
    expect(await prisma.aiUserLimit.count()).toBe(0);
    expect(await prisma.aiLimitDay.count()).toBe(0);
  });

  it('refuses an own limit below 0 or above 1000', async () => {
    const { id: userId } = await createUser();
    await expect(prisma.aiUserLimit.create({ data: { userId, key: 'all_calls', value: 1001 } })).rejects.toThrow();
    await expect(prisma.aiUserLimit.create({ data: { userId, key: 'all_calls', value: -1 } })).rejects.toThrow();
  });
});
