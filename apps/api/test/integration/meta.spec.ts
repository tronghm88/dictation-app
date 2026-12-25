import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma } from './setup';

describe('GET /api/meta (spec 003 R1)', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  it('is public, says both switches are off by default, and is not cached', async () => {
    app = await createTestApp();
    const res = await request(app.getHttpServer()).get('/api/meta');
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/meta');
    expect(res.body).toEqual({ signupEnabled: false, sharedWorkerEnabled: false, googleClientId: null });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('follows the environment switches', async () => {
    app = await createTestApp({ SIGNUP_ENABLED: 'true', SHARED_WORKER_ENABLED: 'true' });
    const res = await request(app.getHttpServer()).get('/api/meta');
    expect(res.body).toEqual({ signupEnabled: true, sharedWorkerEnabled: true, googleClientId: null });
  });
});
