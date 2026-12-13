import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { verifyPassword } from '../../src/auth/password';
import { seedUser } from '../../src/auth/seed-user';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  TEST_JWT_SECRET,
  cookieFrom,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

describe('learner auth (research R5)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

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

  async function login(email: string, password: string) {
    return http().post('/api/auth/login').send({ email, password });
  }

  describe('POST /api/auth/login', () => {
    it('returns a 15-minute access token and sets a hashed, httpOnly, Secure, SameSite=Strict refresh cookie', async () => {
      const user = await createUser();
      const res = await login(user.email, user.password);

      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/auth/login');
      expect(res.body.expiresIn).toBe(900);
      const claims = jwt.verify(res.body.accessToken, TEST_JWT_SECRET) as jwt.JwtPayload;
      expect(claims.sub).toBe(user.id);
      expect(claims.exp! - claims.iat!).toBe(900);

      const setCookie = res.headers['set-cookie'] as unknown as string[];
      const raw = setCookie.find((c) => c.startsWith('refresh_token='))!;
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/Secure/i);
      expect(raw).toMatch(/SameSite=Strict/i);
      expect(raw).toMatch(/Path=\/api\/auth/i);

      const token = cookieFrom(setCookie, 'refresh_token')!.split('=')[1]!;
      const rows = await testPrisma().refreshToken.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.tokenHash).toBe(sha256(decodeURIComponent(token)));
      expect(rows[0]!.tokenHash).not.toContain(token);
    });

    it('matches email case-insensitively', async () => {
      const user = await createUser('owner@example.com');
      const res = await login('OWNER@Example.com', user.password);
      expect(res.status).toBe(200);
    });

    it('returns the same 401 problem for a wrong password and an unknown email', async () => {
      const user = await createUser();
      const wrong = await login(user.email, 'wrong password!');
      const unknown = await login('nobody@example.com', 'wrong password!');
      for (const res of [wrong, unknown]) {
        expect(res.status).toBe(401);
        expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
        expectMatchesContract(res, 'POST', '/auth/login');
        expect(res.headers['set-cookie']).toBeUndefined();
      }
      expect(wrong.body).toEqual(unknown.body);
    });

    it('rejects an invalid body with a 400 problem', async () => {
      const res = await http().post('/api/auth/login').send({ email: 'not-an-email' });
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).toMatchObject({ status: 400, title: expect.any(String) });
    });

    it('rejects malformed JSON with a 400 problem', async () => {
      const res = await http().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });

    it('rate-limits failed logins per email + IP (5 per 15 min) with 429', async () => {
      const user = await createUser();
      for (let i = 0; i < 5; i += 1) {
        expect((await login(user.email, 'wrong password!')).status).toBe(401);
      }
      const limited = await login(user.email, user.password);
      expect(limited.status).toBe(429);
      expectMatchesContract(limited, 'POST', '/auth/login');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

      // another email from the same IP is not blocked
      const other = await createUser('second@example.com');
      expect((await login(other.email, other.password)).status).toBe(200);
    });
  });

  describe('protected routes', () => {
    it('accept a valid bearer token and reject missing, forged or expired tokens', async () => {
      const user = await createUser();
      const { body } = await login(user.email, user.password);

      expect((await http().get('/api/devices').set('Authorization', `Bearer ${body.accessToken}`)).status).toBe(200);

      const missing = await http().get('/api/devices');
      expect(missing.status).toBe(401);
      expect(missing.headers['content-type']).toMatch(/^application\/problem\+json/);

      const forged = jwt.sign({ sub: user.id, typ: 'access' }, 'another-secret-another-secret-123', { expiresIn: 900 });
      expect((await http().get('/api/devices').set('Authorization', `Bearer ${forged}`)).status).toBe(401);

      const expired = jwt.sign({ sub: user.id, typ: 'access' }, TEST_JWT_SECRET, { expiresIn: -10 });
      expect((await http().get('/api/devices').set('Authorization', `Bearer ${expired}`)).status).toBe(401);
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates the refresh token and returns a new access token', async () => {
      const user = await createUser();
      const first = await login(user.email, user.password);
      const cookie1 = cookieFrom(first.headers['set-cookie'], 'refresh_token')!;

      const res = await http().post('/api/auth/refresh').set('Cookie', cookie1);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/auth/refresh');
      const cookie2 = cookieFrom(res.headers['set-cookie'], 'refresh_token')!;
      expect(cookie2).toBeDefined();
      expect(cookie2).not.toBe(cookie1);

      const rows = await testPrisma().refreshToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows[0]!.revokedAt).not.toBeNull();
      expect(rows[1]!.revokedAt).toBeNull();

      expect((await http().post('/api/auth/refresh').set('Cookie', cookie2)).status).toBe(200);
    });

    it('treats reuse of a rotated token as theft: 401 and every token of the user is revoked', async () => {
      const user = await createUser();
      const first = await login(user.email, user.password);
      const cookie1 = cookieFrom(first.headers['set-cookie'], 'refresh_token')!;
      const rotated = await http().post('/api/auth/refresh').set('Cookie', cookie1);
      const cookie2 = cookieFrom(rotated.headers['set-cookie'], 'refresh_token')!;

      const reuse = await http().post('/api/auth/refresh').set('Cookie', cookie1);
      expect(reuse.status).toBe(401);
      expectMatchesContract(reuse, 'POST', '/auth/refresh');

      expect((await http().post('/api/auth/refresh').set('Cookie', cookie2)).status).toBe(401);
      const active = await testPrisma().refreshToken.count({ where: { userId: user.id, revokedAt: null } });
      expect(active).toBe(0);
    });

    it('returns 401 without a cookie, with an unknown token, or with an expired token', async () => {
      const user = await createUser();
      expect((await http().post('/api/auth/refresh')).status).toBe(401);
      expect((await http().post('/api/auth/refresh').set('Cookie', 'refresh_token=unknown')).status).toBe(401);

      const first = await login(user.email, user.password);
      const cookie = cookieFrom(first.headers['set-cookie'], 'refresh_token')!;
      await testPrisma().refreshToken.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await http().post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    });
  });

  describe('POST /api/auth/logout', () => {
    it('revokes the current refresh token and clears the cookie', async () => {
      const user = await createUser();
      const first = await login(user.email, user.password);
      const cookie = cookieFrom(first.headers['set-cookie'], 'refresh_token')!;

      const res = await http()
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .set('Cookie', cookie);
      expect(res.status).toBe(204);
      expectMatchesContract(res, 'POST', '/auth/logout');
      const cleared = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;
      expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);

      expect((await http().post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    });

    it('requires a learner JWT', async () => {
      expect((await http().post('/api/auth/logout')).status).toBe(401);
    });
  });

  describe('seed:user (spec 003 FR-050, was seed:owner)', () => {
    it('creates an active learner with a lower-case email, then updates the password and revokes old refresh tokens', async () => {
      const created = await seedUser(testPrisma(), ' Owner@Example.com ', 'first password 1');
      expect(created.action).toBe('created');
      const row = await testPrisma().user.findUniqueOrThrow({ where: { id: created.userId } });
      expect(row).toMatchObject({ email: 'owner@example.com', status: 'active', dataNoteVersion: null });
      expect((await login('owner@example.com', 'first password 1')).status).toBe(200);

      const updated = await seedUser(testPrisma(), 'owner@example.com', 'second password 2');
      expect(updated).toEqual({ action: 'updated', userId: created.userId });
      const user = await testPrisma().user.findUniqueOrThrow({ where: { id: created.userId } });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(await verifyPassword(user.passwordHash, 'second password 2')).toBe(true);
      expect(await testPrisma().refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
      expect(await testPrisma().user.count({ where: { kind: 'learner' } })).toBe(1);
    });

    it('keeps the status of an existing account (approval goes through the admin page)', async () => {
      const pending = await createUser('wait@example.com', 'old password 1', 'pending');
      await seedUser(testPrisma(), 'wait@example.com', 'new password 22');
      const row = await testPrisma().user.findUniqueOrThrow({ where: { id: pending.id } });
      expect(row.status).toBe('pending');
      expect(await verifyPassword(row.passwordHash, 'new password 22')).toBe(true);
    });

    it('rejects a bad email or password', async () => {
      await expect(seedUser(testPrisma(), 'nope', 'long enough 1')).rejects.toThrow(/email/);
      await expect(seedUser(testPrisma(), 'a@example.com', 'short')).rejects.toThrow(/Password/);
    });

    it('has no register route', async () => {
      const res = await http().post('/api/auth/register').send({ email: 'x@example.com', password: 'password123' });
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });
  });
});
