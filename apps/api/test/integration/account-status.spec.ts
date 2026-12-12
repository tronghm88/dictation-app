import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  cookieFrom,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';

describe('learner account status (spec 003 R2)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) => http().post('/api/auth/login').send({ email, password });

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

  describe('US1: sign-in', () => {
    it('refuses a pending account with 403 account_pending, only after the right password', async () => {
      const u = await createUser('new@example.com', 'right password', 'pending');
      const right = await login(u.email, 'right password');
      expect(right.status).toBe(403);
      expectMatchesContract(right, 'POST', '/auth/login');
      expect(right.body.code).toBe('account_pending');
      expect(right.headers['set-cookie']).toBeUndefined();

      const wrong = await login(u.email, 'wrong password');
      expect(wrong.status).toBe(401);
      expect(wrong.body.code).toBe('invalid_credentials');
    });

    it('refuses a disabled account with 403 account_disabled', async () => {
      const u = await createUser('x@example.com', 'right password', 'disabled');
      const res = await login(u.email, 'right password');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('account_disabled');
    });

    it('sets last_sign_in_at on a successful sign-in', async () => {
      const u = await createUser();
      const before = Date.now();
      expect((await login(u.email, u.password)).status).toBe(200);
      const row = await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } });
      expect(row.lastSignInAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it('does not refresh a session of an account that is no longer active', async () => {
      const u = await createUser();
      const res = await login(u.email, u.password);
      const cookie = cookieFrom(res.headers['set-cookie'] as unknown as string[], 'refresh_token')!;
      await testPrisma().user.update({ where: { id: u.id }, data: { status: 'disabled' } });
      const refresh = await http().post('/api/auth/refresh').set('Cookie', cookie);
      expect(refresh.status).toBe(401);
      expect(refresh.body.code).toBe('invalid_refresh_token');
    });
  });

  describe('US6: a disabled learner', () => {
    it('cannot confirm a device code (403 account_disabled), even with a valid access token', async () => {
      const u = await createUser('d@example.com', 'right password');
      const token = (await login(u.email, 'right password')).body.accessToken as string;
      const start = await http().post('/api/auth/device/start').send({ deviceName: 'Mac mini' });
      expect(start.status).toBe(200);
      await testPrisma().user.update({ where: { id: u.id }, data: { status: 'disabled' } });

      const res = await http()
        .post('/api/auth/device/confirm')
        .set('Authorization', `Bearer ${token}`)
        .send({ userCode: start.body.userCode });
      expect(res.status).toBe(403);
      expectMatchesContract(res, 'POST', '/auth/device/confirm');
      expect(res.body.code).toBe('account_disabled');
    });
  });
});
