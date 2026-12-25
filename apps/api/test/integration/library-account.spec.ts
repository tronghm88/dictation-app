import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedUser } from '../../src/auth/seed-user';
import { randomToken, sha256Hex } from '../../src/common/crypto';
import {
  adminLogin,
  createAdmin,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  TEST_ORIGIN,
  testPrisma,
  truncateAll,
} from './setup';

const LIBRARY_EMAIL = 'library@system.invalid';

/** Spec 004 T008: the system library account can never sign in or be managed as a learner. */
describe('library account rules', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  it('login with its email → 401 invalid_credentials (same as a wrong password)', async () => {
    for (const password of ['any password 123', '!!!!!!!!']) {
      const res = await http().post('/api/auth/login').send({ email: LIBRARY_EMAIL, password });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('invalid_credentials');
    }
  });

  it('login is refused even if the account had a valid password hash', async () => {
    const libraryId = await libraryAccountIdForTest();
    const learner = await createUser('learner@example.com', 'correct horse battery');
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: learner.id } });
    await prisma.user.update({ where: { id: libraryId }, data: { passwordHash } });
    const res = await http().post('/api/auth/login').send({ email: LIBRARY_EMAIL, password: 'correct horse battery' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('invalid_credentials');
  });

  it('refresh with a token of the library account → 401', async () => {
    const libraryId = await libraryAccountIdForTest();
    const token = randomToken();
    await prisma.refreshToken.create({
      data: { id: uuidv7(), userId: libraryId, tokenHash: sha256Hex(token), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const res = await http().post('/api/auth/refresh').set('Cookie', `refresh_token=${token}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('invalid_refresh_token');
    expect(res.body.accessToken).toBeUndefined();
  });

  describe('admin users', () => {
    let cookie: string;
    beforeEach(async () => {
      await createAdmin();
      cookie = await adminLogin(app);
    });

    it('is not in GET /api/admin/users and not counted', async () => {
      await createUser('learner@example.com');
      for (const query of [{}, { q: 'library' }, { q: 'system.invalid' }, { status: 'active' }]) {
        const res = await http().get('/api/admin/users').query(query).set('Cookie', cookie);
        expect(res.status).toBe(200);
        expect((res.body.items as Array<{ email: string }>).map((u) => u.email)).not.toContain(LIBRARY_EMAIL);
      }
      const all = await http().get('/api/admin/users').set('Cookie', cookie);
      expect(all.body.total).toBe(2); // the learner and the admin; not the library account
    });

    it('cannot be disabled or given a new password by an admin (404)', async () => {
      const libraryId = await libraryAccountIdForTest();
      const disable = await http()
        .post(`/api/admin/users/${libraryId}/disable`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie);
      expect(disable.status).toBe(404);
      const password = await http()
        .post(`/api/admin/users/${libraryId}/password`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send({ password: 'a new password 1' });
      expect(password.status).toBe(404);
      expect(await prisma.user.findUniqueOrThrow({ where: { id: libraryId } })).toMatchObject({
        status: 'active',
        passwordHash: '!',
      });
    });
  });

  describe('seed:user', () => {
    it('refuses the library email and changes nothing', async () => {
      await expect(seedUser(prisma, LIBRARY_EMAIL, 'long enough password')).rejects.toThrow(/library account/);
      await expect(seedUser(prisma, ' Library@System.Invalid ', 'long enough password')).rejects.toThrow(/library account/);
      expect((await prisma.user.findFirstOrThrow({ where: { kind: 'library' } })).passwordHash).toBe('!');
    });

    it('the command exits 1 before asking for a password', () => {
      const apiRoot = path.resolve(__dirname, '../..');
      const result = spawnSync(
        process.execPath,
        [require.resolve('ts-node/dist/bin.js'), '--transpile-only', 'src/auth/seed-user.ts', '--email', LIBRARY_EMAIL],
        { cwd: apiRoot, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, encoding: 'utf8' },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('library account');
    });
  });
});
