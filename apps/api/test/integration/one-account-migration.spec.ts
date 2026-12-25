import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { setTestEnv, testPrisma } from './setup';

/** Fast change 20261225-074000: the migration that merges `admins` into `users`, on real data. */
const API = join(__dirname, '../..');
const MIGRATIONS = join(API, 'prisma/migrations');
const MERGE = '20261225090000_one_account_table';
const DB = 'one_account_migration';

describe('migration: one account table', () => {
  let db: PrismaClient;
  let url: string;

  const prisma = (args: string[], input?: string) =>
    execFileSync('npx', ['prisma', ...args], { cwd: API, input, stdio: ['pipe', 'pipe', 'pipe'] });
  const apply = (name: string) =>
    prisma(['db', 'execute', '--url', url, '--file', join(MIGRATIONS, name, 'migration.sql')]);
  const rows = <T>(sql: string) => db.$queryRawUnsafe<T[]>(sql);

  const ids = {
    both: uuidv7(),
    bothAdmin: uuidv7(),
    onlyAdmin: uuidv7(),
    moderator: uuidv7(),
    video: uuidv7(),
  };

  beforeAll(async () => {
    setTestEnv();
    await testPrisma().$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await testPrisma().$executeRawUnsafe(`CREATE DATABASE ${DB}`);
    const target = new URL(process.env.DATABASE_URL!);
    target.pathname = `/${DB}`;
    url = target.toString();

    const names = readdirSync(MIGRATIONS)
      .filter((n) => /^\d/.test(n))
      .sort();
    for (const name of names.filter((n) => n < MERGE)) apply(name);

    // data as it is before the merge: one person with a learner and an admin row, one admin only
    prisma(
      ['db', 'execute', '--url', url, '--stdin'],
      `
      INSERT INTO users (id, email, password_hash, status, google_sub, is_moderator) VALUES
        ('${ids.both}', 'both@example.com', 'learner-hash', 'disabled', 'g-old', true),
        ('${ids.moderator}', 'mod@example.com', 'mod-hash', 'active', NULL, true);
      INSERT INTO admins (id, email, password_hash) VALUES
        ('${ids.bothAdmin}', 'Both@example.com', 'admin-hash'),
        ('${ids.onlyAdmin}', 'only@example.com', 'only-hash');
      INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
        VALUES ('${uuidv7()}', '${ids.both}', 'r', now() + interval '1 day');
      INSERT INTO devices (id, user_id, name, token_hash, serves_library) VALUES
        ('${uuidv7()}', '${ids.both}', 'plain', 'd1', false),
        ('${uuidv7()}', '${ids.both}', 'library', 'd2', true),
        ('${uuidv7()}', '${ids.moderator}', 'other', 'd3', false);
      INSERT INTO device_auth_requests (id, user_id, device_code_hash, user_code, device_name, status, expires_at)
        VALUES ('${uuidv7()}', '${ids.both}', 'c', 'ABCD-EFGH', 'waiting', 'confirmed', now() + interval '1 day');
      INSERT INTO admin_sessions (id, admin_id, token_hash) VALUES ('${uuidv7()}', '${ids.bothAdmin}', 's');
      INSERT INTO audit_events (id, kind, outcome, admin_id) VALUES
        ('${uuidv7()}', 'admin_sign_in', 'ok', '${ids.bothAdmin}'),
        ('${uuidv7()}', 'admin_sign_in', 'ok', '${ids.onlyAdmin}');
      INSERT INTO videos (id, user_id, updated_at, youtube_id, timeline_saved_by_admin_id)
        VALUES ('${ids.video}', '${ids.both}', now(), 'abcdefghijk', '${ids.bothAdmin}');
      INSERT INTO library_suggestions (id, user_id, video_id, status, decided_by_admin_id)
        VALUES ('${uuidv7()}', '${ids.both}', '${ids.video}', 'rejected', '${ids.bothAdmin}');
      `,
    );

    apply(MERGE);
    db = new PrismaClient({ datasources: { db: { url } } });
  }, 180_000);

  afterAll(async () => {
    await db?.$disconnect();
    await testPrisma().$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await testPrisma().$disconnect();
  });

  it('keeps the learner account and its data, and makes it admin with the admin password', async () => {
    const users = await rows<Record<string, unknown>>(
      `SELECT id::text, password_hash, role::text, status::text, google_sub, library_access FROM users
       WHERE email = 'both@example.com'`,
    );
    expect(users).toEqual([
      // it was a moderator too: it keeps reading the library, which the moderator role gave it
      { id: ids.both, password_hash: 'admin-hash', role: 'admin', status: 'active', google_sub: null, library_access: true },
    ]);
    const live = await rows<{ n: number }>('SELECT count(*)::int AS n FROM refresh_tokens WHERE revoked_at IS NULL');
    expect(live).toEqual([{ n: 0 }]);
  });

  it('ends the workers paired to a merged account, except those the operator flagged', async () => {
    const live = await rows<{ name: string }>('SELECT name FROM devices WHERE revoked_at IS NULL ORDER BY name');
    expect(live).toEqual([{ name: 'library' }, { name: 'other' }]);
    expect(await rows('SELECT status::text FROM device_auth_requests')).toEqual([{ status: 'expired' }]);
  });

  it('turns an admin without a learner account into an account with the same id', async () => {
    const users = await rows<Record<string, unknown>>(
      `SELECT id::text, password_hash, role::text, status::text, kind::text FROM users WHERE email = 'only@example.com'`,
    );
    expect(users).toEqual([
      { id: ids.onlyAdmin, password_hash: 'only-hash', role: 'admin', status: 'active', kind: 'learner' },
    ]);
  });

  it('keeps moderators as moderators and leaves one role column', async () => {
    const users = await rows('SELECT email::text, role::text, password_hash FROM users WHERE id = ' + `'${ids.moderator}'`);
    expect(users).toEqual([{ email: 'mod@example.com', role: 'moderator', password_hash: 'mod-hash' }]);
    const columns = await rows("SELECT 1 FROM information_schema.columns WHERE column_name = 'is_moderator'");
    expect(columns).toEqual([]);
  });

  it('points every earlier admin action at the account, and drops the admins table', async () => {
    const audit = await rows<{ admin_id: string }>('SELECT admin_id::text FROM audit_events');
    expect(audit.map((r) => r.admin_id).sort()).toEqual([ids.both, ids.onlyAdmin].sort());
    expect(await rows('SELECT timeline_saved_by_admin_id::text AS id FROM videos')).toEqual([{ id: ids.both }]);
    expect(await rows('SELECT decided_by_admin_id::text AS id FROM library_suggestions')).toEqual([{ id: ids.both }]);
    expect(await rows("SELECT to_regclass('public.admins')::text AS t")).toEqual([{ t: null }]);
    // admin sessions end: everyone signs in again
    expect(await rows('SELECT count(*)::int AS n FROM admin_sessions')).toEqual([{ n: 0 }]);
  });
});
