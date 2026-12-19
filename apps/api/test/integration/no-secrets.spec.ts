import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { seedAdmin } from '../../src/admin/seed-admin';
import { seedUser } from '../../src/auth/seed-user';
import {
  TEST_ORIGIN,
  adminLogin,
  createTestApp,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * SC-011: no password appears in logs or in audit_events. Every log channel (Nest Logger,
 * console, stdout, stderr) is captured while the flows that handle passwords run, including
 * failures (wrong password, invalid input).
 */
describe('no passwords in logs or audit (spec 003 SC-011)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const captured: string[] = [];
  const restore: Array<() => void> = [];

  const SIGNUP_PW = 'signup-secret-PW-1';
  const ADMIN_PW = 'admin-secret-PW-22';
  const NEW_PW = 'reset-secret-PW-333';
  const SEED_PW = 'seed-secret-PW-4444';
  const WRONG_PW = 'wrong-secret-PW-55555';

  function capture(target: object, method: string) {
    const t = target as Record<string, (...args: unknown[]) => unknown>;
    const original = t[method]!;
    t[method] = (...args: unknown[]) => {
      captured.push(
        args.map((a) => (typeof a === 'string' ? a : (JSON.stringify(a) ?? String(a)))).join(' '),
      );
      return method === 'write' ? true : undefined;
    };
    restore.push(() => {
      t[method] = original;
    });
  }

  beforeAll(async () => {
    app = await createTestApp({ SIGNUP_ENABLED: 'true' });
    app.useLogger(['log', 'error', 'warn', 'debug', 'verbose']);
    for (const m of ['log', 'error', 'warn', 'info', 'debug']) capture(console, m);
    capture(process.stdout, 'write');
    capture(process.stderr, 'write');
    for (const m of ['log', 'error', 'warn', 'debug', 'verbose']) capture(Logger, m);
    await truncateAll();
  });
  afterAll(async () => {
    for (const r of restore.reverse()) r();
    await app.close();
    await disconnectTestPrisma();
  });

  it('runs the password flows and finds no password anywhere', async () => {
    await http()
      .post('/api/auth/signup')
      .send({ name: 'New', email: 'new@example.com', password: SIGNUP_PW, acceptDataNote: true })
      .expect(202);
    await http()
      .post('/api/auth/signup')
      .send({ email: 'bad', password: SIGNUP_PW, acceptDataNote: true })
      .expect(422);
    await http().post('/api/auth/login').send({ email: 'new@example.com', password: SIGNUP_PW }).expect(403);
    await http().post('/api/auth/login').send({ email: 'new@example.com', password: WRONG_PW }).expect(401);

    await seedAdmin(testPrisma(), 'admin@example.com', ADMIN_PW);
    await http()
      .post('/api/admin/login')
      .set('Origin', TEST_ORIGIN)
      .send({ email: 'admin@example.com', password: WRONG_PW })
      .expect(401);
    const cookie = await adminLogin(app, 'admin@example.com', ADMIN_PW);
    const user = await testPrisma().user.findUniqueOrThrow({ where: { email: 'new@example.com' } });
    await http()
      .post(`/api/admin/users/${user.id}/password`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({ password: NEW_PW })
      .expect(204);
    await http()
      .post(`/api/admin/users/${user.id}/password`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({ password: 'short' })
      .expect(422);
    await seedUser(testPrisma(), 'seeded@example.com', SEED_PW);

    const audit = JSON.stringify(await testPrisma().auditEvent.findMany());
    const text = captured.join('\n') + audit;
    for (const pw of [SIGNUP_PW, ADMIN_PW, NEW_PW, SEED_PW, WRONG_PW, 'short']) {
      expect(text.includes(pw)).toBe(false);
    }
    expect(audit).not.toContain('new@example.com');
    expect(await testPrisma().auditEvent.count()).toBe(5);
  });
});
