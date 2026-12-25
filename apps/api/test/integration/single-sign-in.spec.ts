import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedAdmin } from '../../src/admin/seed-admin';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { verifyPassword } from '../../src/auth/password';
import { seedUser } from '../../src/auth/seed-user';
import { expectMatchesContract } from '../contract/openapi-validator';
import { GOOGLE_CLIENT_ID, stubGoogle } from './google-stub';
import {
  TEST_ORIGIN,
  adminLogin,
  cookieFrom,
  createAdmin,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';

/** Fast change 20261225-074000, capability single-sign-in-admin-access: one account table. */
const TOKENS = {
  boss: { sub: 'g-boss', email: 'boss@example.com', hd: 'example.com' },
  impostor: { sub: 'g-impostor', email: 'boss@example.com' },
};

describe('one account and one sign-in page for learners and admins', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) =>
    http().post('/api/auth/login').set('Origin', TEST_ORIGIN).send({ email, password });
  const google = (credential: string) =>
    http().post('/api/auth/google').set('Origin', TEST_ORIGIN).send({ credential });
  const setCookies = (res: request.Response) => (res.headers['set-cookie'] ?? []) as unknown as string[];
  const adminCookieOf = (res: request.Response) => {
    const pair = cookieFrom(setCookies(res), 'admin_session');
    return pair && pair !== 'admin_session=' ? pair : undefined;
  };
  const role = (res: request.Response) =>
    http().get('/api/me/role').set('Authorization', `Bearer ${res.body.accessToken}`);
  const session = (cookie: string) => http().get('/api/admin/session').set('Cookie', cookie);
  const account = (email: string) => testPrisma().user.findUniqueOrThrow({ where: { email } });

  beforeAll(async () => {
    app = await createTestApp({ GOOGLE_CLIENT_ID });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    await truncateAll();
    app.get(LoginRateLimiter).reset();
    stubGoogle(TOKENS);
  });

  const expectBothSessions = async (res: request.Response, userId: string) => {
    expect(res.status).toBe(200);
    const raw = setCookies(res).find((c) => c.startsWith('admin_session='));
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/api\/admin/i);
    expect((await session(adminCookieOf(res)!)).status).toBe(200);
    const me = await role(res);
    // an admin does not also get the moderator tools
    expect(me.body).toEqual({ isModerator: false, isAdmin: true });
    expectMatchesContract(me, 'GET', '/me/role');

    // one account: both sessions belong to the same row
    const rows = await testPrisma().user.findMany({ where: { kind: 'learner' } });
    expect(rows.map((u) => u.id)).toEqual([userId]);
    expect((await testPrisma().adminSession.findMany()).map((s) => s.adminId)).toEqual([userId]);
    const events = await testPrisma().auditEvent.findMany({ where: { kind: 'admin_sign_in' } });
    expect(events.map((e) => e.adminId)).toEqual([userId]);
  };

  it('gives the admin account both sessions with Google, even while sign-up is closed', async () => {
    const admin = await createAdmin('boss@example.com');
    await expectBothSessions(await google('boss'), admin.id);
  });

  it('gives the admin account both sessions with its password', async () => {
    const admin = await createAdmin('boss@example.com', 'admin password 123');
    await expectBothSessions(await login('Boss@Example.com', 'admin password 123'), admin.id);
  });

  it('gives a learner no admin session and removes an admin cookie left on the browser', async () => {
    const learner = await createUser('learner@example.com', 'learner pass 1');
    const res = await login(learner.email, learner.password);
    expect(res.status).toBe(200);
    const cleared = setCookies(res).find((c) => c.startsWith('admin_session='));
    expect(cleared).toMatch(/^admin_session=;.*Expires=Thu, 01 Jan 1970/i);
    expect((await role(res)).body.isAdmin).toBe(false);
    expect(await testPrisma().adminSession.count()).toBe(0);
  });

  it('starts no admin session for a request that is not from the web app', async () => {
    await createAdmin('boss@example.com', 'admin password 123');
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'boss@example.com', password: 'admin password 123' });
    expect(res.status).toBe(200);
    expect(adminCookieOf(res)).toBeUndefined();
    expect(await testPrisma().adminSession.count()).toBe(0);
  });

  it('refuses a Google address that Google does not own, and records it', async () => {
    const admin = await createAdmin('boss@example.com');
    const res = await google('impostor');
    expect([res.status, res.body.code]).toEqual([403, 'google_link_not_allowed']);
    expect(await testPrisma().adminSession.count()).toBe(0);
    const failed = await testPrisma().auditEvent.findMany({ where: { kind: 'admin_sign_in_failed' } });
    expect(failed.map((e) => [e.outcome, e.adminId])).toEqual([['google_refused', admin.id]]);
  });

  it('records wrong passwords of the admin account and limits both sign-in addresses together', async () => {
    const admin = await createAdmin('boss@example.com', 'admin password 123');
    for (let i = 0; i < 5; i += 1) expect((await login('boss@example.com', 'wrong guess 1')).status).toBe(401);
    expect((await login('boss@example.com', 'admin password 123')).status).toBe(429);
    const onAdminApi = await http()
      .post('/api/admin/login')
      .set('Origin', TEST_ORIGIN)
      .send({ email: 'boss@example.com', password: 'admin password 123' });
    expect(onAdminApi.status).toBe(429);
    const failed = await testPrisma().auditEvent.findMany({ where: { kind: 'admin_sign_in_failed' } });
    expect(failed.map((e) => e.adminId)).toEqual(Array(5).fill(admin.id));
  });

  it('ends the admin session as soon as the account is not an admin any more', async () => {
    const admin = await createAdmin('boss@example.com', 'admin password 123');
    const cookie = adminCookieOf(await login(admin.email, admin.password))!;
    expect((await session(cookie)).status).toBe(200);
    await testPrisma().user.update({ where: { id: admin.id }, data: { role: 'learner' } });
    expect((await session(cookie)).status).toBe(401);
  });

  describe('admin accounts on the user list', () => {
    const post = (cookie: string, path: string, body?: object) =>
      http().post(`/api/admin${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);

    it('shows who is admin, and refuses to disable an admin, set its password or change its role there', async () => {
      const admin = await createAdmin();
      await createUser('learner@example.com', 'learner pass 1');
      const cookie = await adminLogin(app);

      const list = await http().get('/api/admin/users').set('Cookie', cookie);
      expectMatchesContract(list, 'GET', '/admin/users');
      expect(
        list.body.items.map((u: { email: string; isAdmin: boolean }) => [u.email, u.isAdmin]).sort(),
      ).toEqual([
        ['admin@example.com', true],
        ['learner@example.com', false],
      ]);

      const disable = await post(cookie, `/users/${admin.id}/disable`);
      expect([disable.status, disable.body.code]).toEqual([409, 'admin_account']);
      const password = await post(cookie, `/users/${admin.id}/password`, { password: 'another password 1' });
      expect([password.status, password.body.code]).toEqual([409, 'admin_account']);
      const moderator = await http()
        .put(`/api/admin/users/${admin.id}/moderator`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send({ enabled: true });
      expect([moderator.status, moderator.body.code]).toEqual([409, 'admin_account']);
      const row = await account('admin@example.com');
      expect([row.status, row.role]).toEqual(['active', 'admin']);
      expect(await verifyPassword(row.passwordHash, admin.password)).toBe(true);
    });
  });

  describe('making an account admin', () => {
    /** Workers paired to the account before it was an admin: one plain, one the operator flagged. */
    const pairWorkers = async (userId: string) => {
      const device = (name: string, servesLibrary: boolean) =>
        testPrisma().device.create({ data: { id: uuidv7(), userId, name, tokenHash: name, servesLibrary } });
      await device('plain', false);
      await device('library', true);
      await testPrisma().deviceAuthRequest.create({
        data: {
          id: uuidv7(),
          userId,
          deviceCodeHash: 'code',
          userCode: 'ABCD-EFGH',
          deviceName: 'waiting',
          status: 'confirmed',
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
    };
    const liveWorkers = async (userId: string) =>
      (await testPrisma().device.findMany({ where: { userId, revokedAt: null } })).map((d) => d.name).sort();
    const pairing = async () => (await testPrisma().deviceAuthRequest.findFirstOrThrow()).status;

    it('ends the workers somebody else may have paired, but not those the operator flagged', async () => {
      const seeded = await createUser('seed@example.com', 'typed by anyone');
      await pairWorkers(seeded.id);
      await starts('seed@example.com');
      expect(await liveWorkers(seeded.id)).toEqual(['library']);
      expect(await pairing()).toBe('expired');
    });

    it('seed:admin ends them too, and leaves the workers of an existing admin alone', async () => {
      const learner = await createUser('boss@example.com', 'learner password 1');
      await pairWorkers(learner.id);
      await seedAdmin(testPrisma(), 'boss@example.com', 'admin password 123');
      expect(await liveWorkers(learner.id)).toEqual(['library']);
      expect(await pairing()).toBe('expired');

      // a password reset of an admin keeps the admin's own workers
      await testPrisma().device.updateMany({ data: { revokedAt: null } });
      await seedAdmin(testPrisma(), 'boss@example.com', 'another password 1');
      expect(await liveWorkers(learner.id)).toEqual(['library', 'plain']);
    });

    const starts = async (email: string) => {
      const other = await createTestApp({ ADMIN_EMAIL: email });
      await other.close();
    };

    it('creates the account of ADMIN_EMAIL once, with no usable password', async () => {
      await starts('Seed@Example.com');
      await starts('Seed@Example.com');
      const rows = await testPrisma().user.findMany({ where: { kind: 'learner' } });
      expect(rows.map((u) => [u.email, u.role, u.status])).toEqual([['seed@example.com', 'admin', 'active']]);
      expect(await verifyPassword(rows[0]!.passwordHash, '!')).toBe(false);
    });

    it('turns an existing account into the admin and removes the sign-ins it had', async () => {
      const existing = await createUser('seed@example.com', 'typed by anyone', 'pending');
      await testPrisma().user.update({ where: { id: existing.id }, data: { googleSub: 'g-old' } });
      await testPrisma().refreshToken.create({
        data: { id: uuidv7(), userId: existing.id, tokenHash: 'old', expiresAt: new Date(Date.now() + 60_000) },
      });
      await starts('seed@example.com');

      const row = await account('seed@example.com');
      expect(row).toMatchObject({ id: existing.id, role: 'admin', status: 'active', googleSub: null });
      expect(await verifyPassword(row.passwordHash, existing.password)).toBe(false);
      expect(await testPrisma().refreshToken.count({ where: { userId: existing.id, revokedAt: null } })).toBe(0);
    });

    it('never changes an account that is already an admin', async () => {
      const existing = await createAdmin('seed@example.com', 'admin password 123');
      await starts('seed@example.com');
      const row = await account('seed@example.com');
      expect(row.id).toBe(existing.id);
      expect(await verifyPassword(row.passwordHash, existing.password)).toBe(true);
    });

    it('seed:admin makes a learner account the admin and keeps the account', async () => {
      const learner = await createUser('boss@example.com', 'learner password 1');
      const result = await seedAdmin(testPrisma(), 'boss@example.com', 'admin password 123');
      expect(result).toEqual({ action: 'updated', adminId: learner.id });
      const row = await account('boss@example.com');
      expect(row).toMatchObject({ id: learner.id, role: 'admin', status: 'active' });
      await expectBothSessions(await login('boss@example.com', 'admin password 123'), learner.id);
    });

    it('seed:user does not change the password of an admin account', async () => {
      const admin = await createAdmin('boss@example.com', 'admin password 123');
      await expect(seedUser(testPrisma(), 'boss@example.com', 'learner password 1')).rejects.toThrow(/seed:admin/);
      const row = await account('boss@example.com');
      expect(await verifyPassword(row.passwordHash, admin.password)).toBe(true);
    });
  });
});
