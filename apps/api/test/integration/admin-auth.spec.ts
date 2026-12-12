import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AdminSessionsReaper } from '../../src/admin/admin-sessions-reaper';
import { seedAdmin } from '../../src/admin/seed-admin';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { verifyPassword } from '../../src/auth/password';
import { expectMatchesContract } from '../contract/openapi-validator';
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

describe('admin sign-in (spec 003 US3)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const adminPost = (path: string, body?: object) => http().post(path).set('Origin', TEST_ORIGIN).send(body);

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    app.get(LoginRateLimiter).reset();
  });

  it('signs in with a server-side session in an httpOnly, Strict cookie on /api/admin', async () => {
    const admin = await createAdmin();
    const res = await adminPost('/api/admin/login', { email: 'Admin@Example.com', password: admin.password });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'POST', '/admin/login');
    expect(res.body).toEqual({ email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 });

    const raw = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('admin_session='),
    )!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Secure/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/api\/admin/i);
    expect(raw).not.toMatch(/Expires=/i);

    const token = cookieFrom([raw], 'admin_session')!.split('=')[1]!;
    const rows = await testPrisma().adminSession.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(token);
    expect(rows[0]!.tokenHash).toHaveLength(64);

    const events = await testPrisma().auditEvent.findMany();
    expect(events.map((e) => [e.kind, e.outcome, e.adminId])).toEqual([['admin_sign_in', 'ok', admin.id]]);
  });

  it('gives a learner the same 401 as a wrong password, and keeps admin and learner sign-in apart', async () => {
    const admin = await createAdmin();
    const learner = await createUser('learner@example.com', 'learner pass 1');

    const wrong = await adminPost('/api/admin/login', { email: admin.email, password: 'wrong password' });
    const asLearner = await adminPost('/api/admin/login', {
      email: learner.email,
      password: learner.password,
    });
    expect(wrong.status).toBe(401);
    expect(asLearner.status).toBe(401);
    expect(asLearner.body).toEqual(wrong.body);
    expect(asLearner.headers['set-cookie']).toBeUndefined();

    const adminOnLearner = await http()
      .post('/api/auth/login')
      .send({ email: admin.email, password: admin.password });
    expect(adminOnLearner.status).toBe(401);

    const failed = await testPrisma().auditEvent.findMany({ where: { kind: 'admin_sign_in_failed' } });
    expect(failed).toHaveLength(2);
    // an unknown admin email stores no email and no admin id
    expect(failed.find((e) => e.adminId === null)?.targetEmailMasked).toBeNull();
  });

  it('never accepts a learner token on admin routes, nor the admin cookie on learner routes', async () => {
    await createAdmin();
    const cookie = await adminLogin(app);
    const learner = await createUser('learner@example.com', 'learner pass 1');
    const token = (
      await http().post('/api/auth/login').send({ email: learner.email, password: learner.password })
    ).body.accessToken as string;

    const withBearer = await http().get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(withBearer.status).toBe(401);
    expect(withBearer.body.code).toBe('admin_session_required');

    const cookieOnLearner = await http().get('/api/videos').set('Cookie', cookie);
    expect(cookieOnLearner.status).toBe(401);

    const session = await http().get('/api/admin/session').set('Cookie', cookie);
    expect(session.status).toBe(200);
    expectMatchesContract(session, 'GET', '/admin/session');
  });

  it('refuses state-changing admin requests from another origin', async () => {
    const admin = await createAdmin();
    const cookie = await adminLogin(app);
    const login = await http()
      .post('/api/admin/login')
      .set('Origin', 'https://evil.example')
      .send({ email: admin.email, password: admin.password });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('bad_origin');

    const logout = await http().post('/api/admin/logout').set('Cookie', cookie);
    expect(logout.status).toBe(403);
    expect(logout.body.code).toBe('bad_origin');
  });

  it('rate-limits failed admin sign-ins like learner sign-ins (FR-023)', async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await adminPost('/api/admin/login', { email: admin.email, password: 'wrong password' })).status,
      ).toBe(401);
    }
    const limited = await adminPost('/api/admin/login', { email: admin.email, password: admin.password });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('signs out: the session is revoked and the cookie cleared', async () => {
    await createAdmin();
    const cookie = await adminLogin(app);
    const out = await http().post('/api/admin/logout').set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/admin_session=;/);
    expect((await http().get('/api/admin/session').set('Cookie', cookie)).status).toBe(401);
    // repeating is a no-op
    expect(
      (await http().post('/api/admin/logout').set('Origin', TEST_ORIGIN).set('Cookie', cookie)).status,
    ).toBe(204);
  });

  it('ends a session after 30 minutes without activity and 8 hours after sign-in', async () => {
    await createAdmin();
    const cookie = await adminLogin(app);
    const prisma = testPrisma();

    await prisma.adminSession.updateMany({ data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
    const idle = await http().get('/api/admin/session').set('Cookie', cookie);
    expect(idle.status).toBe(401);
    expect(idle.body.code).toBe('admin_session_required');

    const cookie2 = await adminLogin(app);
    await prisma.adminSession.updateMany({
      where: { revokedAt: null },
      data: { createdAt: new Date(Date.now() - 8 * 3_600_000 - 1000) },
    });
    expect((await http().get('/api/admin/session').set('Cookie', cookie2)).status).toBe(401);
  });

  describe('seed:admin (FR-021)', () => {
    it('creates an admin, then resets the password and ends all its sessions', async () => {
      const created = await seedAdmin(testPrisma(), ' Boss@Example.com ', 'first password 1');
      expect(created.action).toBe('created');
      const cookie = await adminLogin(app, 'boss@example.com', 'first password 1');

      const updated = await seedAdmin(testPrisma(), 'boss@example.com', 'second password 2');
      expect(updated).toEqual({ action: 'updated', adminId: created.adminId });
      const row = await testPrisma().admin.findUniqueOrThrow({ where: { id: created.adminId } });
      expect(await verifyPassword(row.passwordHash, 'second password 2')).toBe(true);
      expect((await http().get('/api/admin/session').set('Cookie', cookie)).status).toBe(401);
    });

    it('rejects a bad email or password', async () => {
      await expect(seedAdmin(testPrisma(), 'nope', 'long enough 1')).rejects.toThrow(/email/);
      await expect(seedAdmin(testPrisma(), 'a@example.com', 'short')).rejects.toThrow(/Password/);
    });
  });

  it('deletes sessions that ended more than a day ago, and keeps live ones', async () => {
    await createAdmin();
    await adminLogin(app);
    const live = await adminLogin(app);
    const day = 24 * 3_600_000;
    const [a, b] = await testPrisma().adminSession.findMany({ orderBy: { createdAt: 'asc' } });
    await testPrisma().adminSession.update({
      where: { id: a!.id },
      data: { revokedAt: new Date(Date.now() - day - 1000) },
    });
    expect(await app.get(AdminSessionsReaper).deleteEnded()).toBe(1);
    expect((await testPrisma().adminSession.findMany()).map((s) => s.id)).toEqual([b!.id]);
    expect((await http().get('/api/admin/session').set('Cookie', live)).status).toBe(200);

    await testPrisma().adminSession.update({
      where: { id: b!.id },
      data: { lastSeenAt: new Date(Date.now() - day - 31 * 60_000) },
    });
    expect(await app.get(AdminSessionsReaper).deleteEnded()).toBe(1);
  });
});
