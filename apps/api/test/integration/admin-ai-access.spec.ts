import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { seedUser } from '../../src/auth/seed-user';
import { SignupRateLimiter } from '../../src/auth/signup-rate-limiter';
import { AiUsageService } from '../../src/ai-usage/ai-usage.service';
import { expectMatchesContract } from '../contract/openapi-validator';
import { GOOGLE_CLIENT_ID, stubGoogle } from './google-stub';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 013 T020 (FR-035): an account made after the feature has no online AI until an admin turns it on. */
describe('AI access of an account (spec 013)', () => {
  let app: INestApplication;
  let cookie: string;
  let adminId: string;
  const http = () => request(app.getHttpServer());
  const setAccess = (id: string, body: unknown) =>
    http().put(`/api/admin/users/${id}/ai-access`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body as object);
  const aiEnabled = async (email: string) =>
    (await testPrisma().user.findFirstOrThrow({ where: { email } })).aiEnabled;
  const offUser = async (email: string) => {
    const user = await createUser(email);
    await testPrisma().user.update({ where: { id: user.id }, data: { aiEnabled: false } });
    return user;
  };

  beforeAll(async () => {
    app = await createTestApp({ GOOGLE_CLIENT_ID, SIGNUP_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
    jest.restoreAllMocks();
  }, 30_000);
  beforeEach(async () => {
    await truncateAll();
    app.get(LoginRateLimiter).reset();
    app.get(SignupRateLimiter).reset();
    adminId = (await createAdmin()).id;
    cookie = await adminLogin(app);
  });

  it('turns AI on and off at once, with one audit row each', async () => {
    const user = await offUser('a@example.com');
    const usage = app.get(AiUsageService);

    const on = await setAccess(user.id, { enabled: true });
    expect(on.status).toBe(200);
    expectMatchesContract(on, 'PUT', '/admin/users/{id}/ai-access');
    expect(on.body).toMatchObject({ id: user.id, aiEnabled: true });
    expect(await usage.limitFor(user.id, 'writing_review')).toBe(4);

    const off = await setAccess(user.id, { enabled: false });
    expect(off.body.aiEnabled).toBe(false);
    expect(await usage.limitFor(user.id, 'writing_review')).toBe(0);

    const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'ai_access_set' }, orderBy: { at: 'asc' } });
    expect(audit.map((a) => [a.outcome, a.adminId, a.targetUserId, a.detail])).toEqual([
      ['ok', adminId, user.id, { enabled: true }],
      ['ok', adminId, user.id, { enabled: false }],
    ]);
  });

  it('shows the state of every account in the user list', async () => {
    await offUser('a@example.com');
    const list = await http().get('/api/admin/users').query({ q: 'a@example.com' }).set('Cookie', cookie);
    expectMatchesContract(list, 'GET', '/admin/users');
    expect(list.body.items).toEqual([expect.objectContaining({ email: 'a@example.com', aiEnabled: false })]);
  });

  it('answers 404 for an unknown account and the library account, 422 for a bad body', async () => {
    const library = await testPrisma().user.findFirstOrThrow({ where: { kind: 'library' } });
    expect((await setAccess('01900000-0000-7000-8000-000000000000', { enabled: true })).status).toBe(404);
    expect((await setAccess(library.id, { enabled: true })).status).toBe(404);
    const user = await offUser('a@example.com');
    expect((await setAccess(user.id, { enabled: 'yes' })).status).toBe(422);
    expect(await aiEnabled('a@example.com')).toBe(false);
  });

  it('is for an administrator session only', async () => {
    const user = await offUser('a@example.com');
    const learner = await http().post('/api/auth/login').send({ email: user.email, password: user.password });
    const res = await http()
      .put(`/api/admin/users/${user.id}/ai-access`)
      .set('Origin', TEST_ORIGIN)
      .set('Authorization', `Bearer ${learner.body.accessToken}`)
      .send({ enabled: true });
    expect(res.status).toBe(401);
    expect(await aiEnabled('a@example.com')).toBe(false);
  });

  it('is off for a new account, however it was made', async () => {
    stubGoogle({ anna: { sub: 'g-1', email: 'anna@gmail.com', name: 'Anna' } });
    await http().post('/api/auth/google').set('Origin', TEST_ORIGIN).send({ credential: 'anna', acceptDataNote: true });
    await http()
      .post('/api/auth/signup')
      .send({ name: 'Ben', email: 'ben@example.com', password: 'a fine password', acceptDataNote: true });
    const ben = await testPrisma().user.findFirstOrThrow({ where: { email: 'ben@example.com' } });
    await http().post(`/api/admin/users/${ben.id}/approve`).set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    await seedUser(testPrisma(), 'seeded@example.com', 'a fine password');

    for (const email of ['anna@gmail.com', 'ben@example.com', 'seeded@example.com']) {
      expect([email, await aiEnabled(email)]).toEqual([email, false]);
    }
  });
});
