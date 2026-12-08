import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { createTestApp, createUser, disconnectTestPrisma, truncateAll } from './setup';

/**
 * Behind nginx the api sees nginx's address. With TRUST_PROXY set to nginx's address
 * (supertest connects from loopback, like nginx on the same VPS), the login rate limit uses the
 * client IP from X-Forwarded-For, so an attacker cannot lock the owner out from another IP.
 */
async function lockOut(app: INestApplication, email: string, ip: string): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    const res = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password: 'wrong password!' });
    expect(res.status).toBe(401);
  }
}

function loginFrom(app: INestApplication, ip: string, email: string, password: string) {
  return request(app.getHttpServer()).post('/api/auth/login').set('X-Forwarded-For', ip).send({ email, password });
}

describe('TRUST_PROXY and the login rate limit', () => {
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  describe('TRUST_PROXY=loopback (nginx on the same host)', () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await createTestApp({ TRUST_PROXY: 'loopback' });
    });
    afterAll(async () => {
      await app.close();
      delete process.env.TRUST_PROXY;
    });
    beforeEach(async () => {
      await truncateAll();
      app.get(LoginRateLimiter).reset();
    });

    it('limits per client IP from X-Forwarded-For: an attacker does not lock out the owner', async () => {
      const user = await createUser();
      await lockOut(app, user.email, '198.51.100.7');
      expect((await loginFrom(app, '198.51.100.7', user.email, user.password)).status).toBe(429);
      expect((await loginFrom(app, '203.0.113.5', user.email, user.password)).status).toBe(200);
    });

    it('uses the address added by the trusted proxy, not one the client put first', async () => {
      const user = await createUser();
      // the client sends a fake first hop; nginx appends the real client IP
      await lockOut(app, user.email, '10.9.9.9, 198.51.100.7');
      expect((await loginFrom(app, '1.2.3.4, 198.51.100.7', user.email, user.password)).status).toBe(429);
    });
  });

  describe('TRUST_PROXY not set', () => {
    let app: INestApplication;
    beforeAll(async () => {
      delete process.env.TRUST_PROXY;
      app = await createTestApp();
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
      app.get(LoginRateLimiter).reset();
    });

    it('ignores X-Forwarded-For, so a client cannot dodge the limit by faking it', async () => {
      const user = await createUser();
      await lockOut(app, user.email, '198.51.100.7');
      expect((await loginFrom(app, '203.0.113.5', user.email, user.password)).status).toBe(429);
    });
  });
});
