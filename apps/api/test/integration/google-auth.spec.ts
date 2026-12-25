import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { seedUser } from '../../src/auth/seed-user';
import { SignupRateLimiter } from '../../src/auth/signup-rate-limiter';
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

/** Fast change 20261225-074000, capability google-sign-in. */
const TOKENS = {
  anna: { sub: 'g-anna', email: 'Anna@Gmail.com', name: 'Anna Lee' },
  annaRenamed: { sub: 'g-anna', email: 'anna.new@gmail.com' },
  annaOtherAccount: { sub: 'g-other', email: 'anna@gmail.com' },
  bea: { sub: 'g-bea', email: 'bea@gmail.com', name: 'Bích Ngọc' },
  work: { sub: 'g-work', email: 'owner@example.com', hd: 'example.com' },
  thirdParty: { sub: 'g-third', email: 'owner@yahoo.com' },
  unverified: { sub: 'g-unverified', email: 'anna@gmail.com', email_verified: false },
};

const google = (app: INestApplication, credential: string, extra: object = {}) =>
  request(app.getHttpServer())
    .post('/api/auth/google')
    .set('Origin', TEST_ORIGIN)
    .send({ credential, ...extra });
const password = (app: INestApplication, email: string, secret: string) =>
  request(app.getHttpServer()).post('/api/auth/login').send({ email, password: secret });
const users = () => testPrisma().user.findMany({ where: { kind: 'learner' } });
const subOf = async (email: string) => {
  const rows = await testPrisma().$queryRaw<Array<{ google_sub: string | null }>>`
    SELECT google_sub FROM users WHERE email = ${email}::citext`;
  return rows[0]?.google_sub;
};

describe('Google sign-in', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ GOOGLE_CLIENT_ID, SIGNUP_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    await truncateAll();
    app.get(LoginRateLimiter).reset();
    app.get(SignupRateLimiter).reset();
    stubGoogle(TOKENS);
  });

  it('tells the web app the client id', async () => {
    const res = await request(app.getHttpServer()).get('/api/meta');
    expect(res.body.googleClientId).toBe(GOOGLE_CLIENT_ID);
    expectMatchesContract(res, 'GET', '/meta');
  });

  it('refuses a bad or unverified token and another origin, and creates nothing', async () => {
    for (const credential of ['forged', 'unverified']) {
      const res = await google(app, credential, { acceptDataNote: true });
      expect([res.status, res.body.code]).toEqual([401, 'invalid_google_token']);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    const foreign = await request(app.getHttpServer())
      .post('/api/auth/google')
      .set('Origin', 'https://evil.example')
      .send({ credential: 'anna', acceptDataNote: true });
    expect([foreign.status, foreign.body.code]).toEqual([403, 'bad_origin']);
    expect(await users()).toHaveLength(0);
  });

  it('asks for the data note, then creates an active account and signs in', async () => {
    const first = await google(app, 'anna');
    expect([first.status, first.body.code]).toEqual([409, 'data_note_required']);
    expect(await users()).toHaveLength(0);

    const res = await google(app, 'anna', { acceptDataNote: true });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'POST', '/auth/google');
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookieFrom(cookies, 'refresh_token')).toBeDefined();

    const [user] = await users();
    expect(user).toMatchObject({ email: 'anna@gmail.com', status: 'active', displayName: 'Anna Lee' });
    expect(user!.dataNoteAcceptedAt).not.toBeNull();
    expect(user!.lastSignInAt).not.toBeNull();
    expect(await subOf('anna@gmail.com')).toBe('g-anna');

    const me = await request(app.getHttpServer())
      .get('/api/me/settings')
      .set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
  });

  it('keeps a Google name only when it follows the name rule', async () => {
    expect((await google(app, 'bea', { acceptDataNote: true })).status).toBe(200);
    expect((await users())[0]!.displayName).toBeNull();
  });

  it('opens the existing account, keeps its password, and then follows the Google user id', async () => {
    const owner = await createUser('anna@gmail.com', 'owner password 1');
    expect((await google(app, 'anna')).status).toBe(200);
    expect(await subOf('anna@gmail.com')).toBe('g-anna');
    expect((await password(app, owner.email, owner.password)).status).toBe(200);

    expect((await google(app, 'annaRenamed')).status).toBe(200);
    expect(await users()).toHaveLength(1);
  });

  it('links a Google Workspace address', async () => {
    await createUser('owner@example.com');
    expect((await google(app, 'work')).status).toBe(200);
    expect(await users()).toHaveLength(1);
  });

  it('refuses an address Google does not own, or one linked to another Google user', async () => {
    await createUser('owner@yahoo.com');
    const thirdParty = await google(app, 'thirdParty');
    expect([thirdParty.status, thirdParty.body.code]).toEqual([403, 'google_link_not_allowed']);

    await createUser('anna@gmail.com');
    expect((await google(app, 'anna')).status).toBe(200);
    const other = await google(app, 'annaOtherAccount');
    expect([other.status, other.body.code]).toEqual([403, 'google_link_not_allowed']);
    expect(await subOf('anna@gmail.com')).toBe('g-anna');
  });

  it('creates no account for an address Google does not own', async () => {
    const res = await google(app, 'thirdParty', { acceptDataNote: true });
    expect([res.status, res.body.code]).toEqual([403, 'google_link_not_allowed']);
    expect(await users()).toHaveLength(0);
  });

  it('forgets the linked Google user when the password is reset', async () => {
    await createUser('anna@gmail.com');
    expect((await google(app, 'anna')).status).toBe(200);
    await seedUser(testPrisma(), 'anna@gmail.com', 'a brand new password');
    expect(await subOf('anna@gmail.com')).toBeNull();

    expect((await google(app, 'anna')).status).toBe(200);
    const admin = await createAdmin();
    const cookie = await adminLogin(app);
    const reset = await request(app.getHttpServer())
      .post(`/api/admin/users/${(await users())[0]!.id}/password`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({ password: 'another new password' });
    expect([reset.status, admin.id !== '']).toEqual([204, true]);
    expect(await subOf('anna@gmail.com')).toBeNull();
  });

  it('answers two first sign-ins at the same time without a server error', async () => {
    const both = await Promise.all([
      google(app, 'anna', { acceptDataNote: true }),
      google(app, 'anna', { acceptDataNote: true }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await users()).toHaveLength(1);
  });

  it('refuses a disabled account', async () => {
    await createUser('anna@gmail.com', 'anna password 1', 'disabled');
    const res = await google(app, 'anna', { acceptDataNote: true });
    expect([res.status, res.body.code]).toEqual([403, 'account_disabled']);
  });

  it('activates a pending account and stops the password nobody proved they own', async () => {
    await createUser('anna@gmail.com', 'typed by a stranger', 'pending');
    expect((await google(app, 'anna')).status).toBe(200);
    expect((await users())[0]!.status).toBe('active');
    const old = await password(app, 'anna@gmail.com', 'typed by a stranger');
    expect([old.status, old.body.code]).toEqual([401, 'invalid_credentials']);
  });

  it('counts new accounts in the sign-up rate limit', async () => {
    const limited = await createTestApp({ GOOGLE_CLIENT_ID, SIGNUP_ENABLED: 'true', SIGNUP_RATE_LIMIT_MAX: '1' });
    try {
      expect((await google(limited, 'anna', { acceptDataNote: true })).status).toBe(200);
      const second = await google(limited, 'bea', { acceptDataNote: true });
      expect([second.status, second.body.code]).toEqual([429, 'too_many_signup_attempts']);
    } finally {
      await limited.close();
    }
  });

  it('creates no account while sign-up is closed, but existing accounts still sign in', async () => {
    const closed = await createTestApp({ GOOGLE_CLIENT_ID });
    try {
      const res = await google(closed, 'anna', { acceptDataNote: true });
      expect([res.status, res.body.code]).toEqual([403, 'signup_closed']);
      expect(await users()).toHaveLength(0);

      await createUser('anna@gmail.com', 'anna password 1', 'pending');
      const pending = await google(closed, 'anna');
      expect([pending.status, pending.body.code]).toEqual([403, 'account_pending']);

      await createUser('owner@example.com');
      expect((await google(closed, 'work')).status).toBe(200);
    } finally {
      await closed.close();
    }
  });

  it('is off without a client id', async () => {
    const off = await createTestApp();
    try {
      const res = await google(off, 'anna');
      expect([res.status, res.body.code]).toEqual([404, 'google_signin_disabled']);
      const meta = await request(off.getHttpServer()).get('/api/meta');
      expect(meta.body.googleClientId).toBeNull();
    } finally {
      await off.close();
    }
  });
});
