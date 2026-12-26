import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { verifyPassword } from '../../src/auth/password';
import { SignupRateLimiter } from '../../src/auth/signup-rate-limiter';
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

describe('admin user management (spec 003 US4, US6, US7)', () => {
  let app: INestApplication;
  let cookie: string;
  let adminId: string;
  const http = () => request(app.getHttpServer());
  const list = (query: Record<string, string | number> = {}) =>
    http().get('/api/admin/users').query(query).set('Cookie', cookie);
  const act = (id: string, action: string, body?: object) =>
    http()
      .post(`/api/admin/users/${id}/${action}`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  const login = (email: string, password: string) => http().post('/api/auth/login').send({ email, password });

  /** Inserts users with created_at one second apart, oldest first. */
  async function seedUsers(n: number, status: 'pending' | 'active' = 'pending'): Promise<void> {
    const base = Date.now() - n * 1000;
    await testPrisma().user.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        id: uuidv7(),
        email: `user${String(i).padStart(3, '0')}@example.com`,
        passwordHash: 'x',
        status,
        createdAt: new Date(base + i * 1000),
      })),
    });
  }

  beforeAll(async () => {
    app = await createTestApp({ SIGNUP_ENABLED: 'true', LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    app.get(LoginRateLimiter).reset();
    app.get(SignupRateLimiter).reset();
    adminId = (await createAdmin()).id;
    cookie = await adminLogin(app);
  });

  describe('US4: list', () => {
    it('lists newest first, 50 per page, with total and pendingCount, and only the account fields', async () => {
      await seedUsers(100, 'pending');
      await seedUsers(0);
      await createUser('owner@example.com', 'owner password', 'active');
      const first = await list();
      expect(first.status).toBe(200);
      expectMatchesContract(first, 'GET', '/admin/users');
      expect(first.body).toMatchObject({ page: 1, pageSize: 50, total: 102, pendingCount: 100 });
      expect(first.body.items).toHaveLength(50);
      expect(first.body.items[0].email).toBe('owner@example.com');
      // the admin's account is on the list too: one account table (fast 20261225-074000)
      expect(first.body.items[1].email).toBe('admin@example.com');
      expect(first.body.items[2].email).toBe('user099@example.com');
      // spec 004 FR-011, FR-021 add libraryAccess and dailyLessonQuota (contracts/admin-api-delta.md);
      // spec 013 FR-035 adds aiEnabled
      expect(Object.keys(first.body.items[0]).sort()).toEqual([
        'aiEnabled',
        'createdAt',
        'dailyLessonQuota',
        'email',
        'id',
        'isAdmin',
        'isModerator',
        'lastSignInAt',
        'libraryAccess',
        'name',
        'status',
      ]);

      const third = await list({ page: 3 });
      expect(third.body.items.map((u: { email: string }) => u.email)).toEqual(['user001@example.com', 'user000@example.com']);
    });

    it('filters by status and searches the email (case-insensitive, % and _ literal)', async () => {
      await createUser('anna@example.com', 'some password', 'pending');
      await createUser('Bob_1@example.com'.toLowerCase(), 'some password', 'active');
      await createUser('bobx1@example.com', 'some password', 'active');
      await createUser('c%d@example.com', 'some password', 'disabled');

      expect((await list({ q: 'ANN' })).body.items.map((u: { email: string }) => u.email)).toEqual([
        'anna@example.com',
      ]);
      expect((await list({ q: 'bob_' })).body.items.map((u: { email: string }) => u.email)).toEqual([
        'bob_1@example.com',
      ]);
      expect((await list({ q: '%' })).body.items.map((u: { email: string }) => u.email)).toEqual([
        'c%d@example.com',
      ]);
      const active = await list({ status: 'active' });
      expect(active.body.total).toBe(3); // two learners and the admin
      expect(active.body.pendingCount).toBe(1);
    });

    it('shows the name (null when none) and searches part of the name too (fast 20261219-113633)', async () => {
      const named = await createUser('mai@example.com', 'some password', 'active');
      await testPrisma().user.update({ where: { id: named.id }, data: { displayName: 'Windy H' } });
      await createUser('windyx@example.com', 'some password', 'pending');
      await createUser('other@example.com', 'some password', 'active');

      const all = await list();
      expectMatchesContract(all, 'GET', '/admin/users');
      const byEmail = Object.fromEntries(all.body.items.map((u: { email: string; name: string | null }) => [u.email, u.name]));
      expect(byEmail).toEqual({
        'admin@example.com': null,
        'mai@example.com': 'Windy H',
        'windyx@example.com': null,
        'other@example.com': null,
      });

      const found = await list({ q: 'WIND' });
      expect(found.body.items.map((u: { email: string }) => u.email).sort()).toEqual(['mai@example.com', 'windyx@example.com']);
      expect(found.body.total).toBe(2);
    });

    it('rejects a bad query with 422', async () => {
      expect((await list({ status: 'nope' })).status).toBe(422);
      expect((await list({ page: 0 })).status).toBe(422);
    });
  });

  describe('US4: approve and reject', () => {
    it('approves a pending account; the learner can sign in and sees an empty list', async () => {
      const u = await createUser('new@example.com', 'learner password', 'pending');
      const res = await act(u.id, 'approve');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/users/{id}/approve');
      expect(res.body).toMatchObject({ id: u.id, status: 'active' });

      const signIn = await login(u.email, u.password);
      expect(signIn.status).toBe(200);
      const videos = await http()
        .get('/api/videos')
        .set('Authorization', `Bearer ${signIn.body.accessToken}`);
      expect(videos.status).toBe(200);
      expect(videos.body).toEqual([]);

      const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'approve' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        outcome: 'ok',
        targetUserId: u.id,
        targetEmailMasked: 'n***@example.com',
      });
    });

    it('rejects a pending account: the row is gone and the email can sign up again', async () => {
      const u = await createUser('gone@example.com', 'learner password', 'pending');
      expect((await act(u.id, 'reject')).status).toBe(204);
      expect(await testPrisma().user.findUnique({ where: { id: u.id } })).toBeNull();
      expect((await login(u.email, u.password)).status).toBe(401);

      const again = await http()
        .post('/api/auth/signup')
        .send({ name: 'Again', email: u.email, password: 'another password', acceptDataNote: true });
      expect(again.status).toBe(202);
      const row = await testPrisma().user.findUniqueOrThrow({ where: { email: u.email } });
      expect(row.id).not.toBe(u.id);
      expect(row.status).toBe('pending');

      const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'reject' } });
      expect(audit[0]).toMatchObject({
        outcome: 'ok',
        targetUserId: u.id,
        targetEmailMasked: 'g***@example.com',
      });
    });

    it('answers 409 status_changed with the current status, and 404 for an unknown id', async () => {
      const active = await createUser('a@example.com', 'learner password', 'active');
      const res = await act(active.id, 'approve');
      expect(res.status).toBe(409);
      expectMatchesContract(res, 'POST', '/admin/users/{id}/approve');
      expect(res.body).toMatchObject({ code: 'status_changed', currentStatus: 'active' });
      expect((await act(active.id, 'reject')).body.currentStatus).toBe('active');

      expect((await act(uuidv7(), 'approve')).status).toBe(404);
      expect((await act('not-a-uuid', 'approve')).status).toBe(404);
      const conflicts = await testPrisma().auditEvent.findMany({ where: { outcome: 'status_changed' } });
      expect(conflicts).toHaveLength(2);
    });

    it('lets exactly one of a parallel approve and reject win', async () => {
      const u = await createUser('race@example.com', 'learner password', 'pending');
      const [a, r] = await Promise.all([act(u.id, 'approve'), act(u.id, 'reject')]);
      const codes = [a.status, r.status].sort();
      expect(codes.filter((c) => c === 409)).toHaveLength(1);
      expect(codes.some((c) => c === 200 || c === 204)).toBe(true);
    });

    it('needs an admin session and the right Origin', async () => {
      const u = await createUser('p@example.com', 'learner password', 'pending');
      expect((await http().post(`/api/admin/users/${u.id}/approve`).set('Origin', TEST_ORIGIN)).status).toBe(
        401,
      );
      expect((await http().post(`/api/admin/users/${u.id}/approve`).set('Cookie', cookie)).status).toBe(403);
    });
  });

  describe('SC-003: learners are isolated, and the admin sees no learning data', () => {
    it('each learner sees only their own videos and notebook', async () => {
      const a = await createUser('a@example.com', 'learner password a');
      const b = await createUser('b@example.com', 'learner password b');
      const ta = (await login(a.email, a.password)).body.accessToken as string;
      const tb = (await login(b.email, b.password)).body.accessToken as string;
      await http()
        .post('/api/videos')
        .set('Authorization', `Bearer ${ta}`)
        .send({ url: 'https://youtu.be/aaaaaaaaaaa' })
        .expect(201);
      await http()
        .post('/api/videos')
        .set('Authorization', `Bearer ${tb}`)
        .send({ url: 'https://youtu.be/bbbbbbbbbbb' })
        .expect(201);

      const va = await http().get('/api/videos').set('Authorization', `Bearer ${ta}`);
      const vb = await http().get('/api/videos').set('Authorization', `Bearer ${tb}`);
      expect(va.body.map((v: { youtubeId: string }) => v.youtubeId)).toEqual(['aaaaaaaaaaa']);
      expect(vb.body.map((v: { youtubeId: string }) => v.youtubeId)).toEqual(['bbbbbbbbbbb']);
      const na = await http().get('/api/notebook').set('Authorization', `Bearer ${ta}`);
      expect(na.status).toBe(200);

      const admin = await list();
      expect(JSON.stringify(admin.body)).not.toMatch(/aaaaaaaaaaa|bbbbbbbbbbb/);
    });
  });

  describe('US6: disable and enable', () => {
    it('disables an active account and revokes its refresh tokens; enable restores sign-in', async () => {
      const u = await createUser('d@example.com', 'learner password', 'active');
      const signIn = await login(u.email, u.password);
      const refresh = cookieFrom(signIn.headers['set-cookie'] as unknown as string[], 'refresh_token')!;

      const off = await act(u.id, 'disable');
      expect(off.status).toBe(200);
      expectMatchesContract(off, 'POST', '/admin/users/{id}/disable');
      expect(off.body.status).toBe('disabled');
      expect(await testPrisma().refreshToken.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
      expect((await http().post('/api/auth/refresh').set('Cookie', refresh)).status).toBe(401);
      expect((await login(u.email, u.password)).body.code).toBe('account_disabled');

      const on = await act(u.id, 'enable');
      expect(on.status).toBe(200);
      expect(on.body.status).toBe('active');
      expect((await login(u.email, u.password)).status).toBe(200);

      const kinds = (
        await testPrisma().auditEvent.findMany({ where: { targetUserId: u.id }, orderBy: { at: 'asc' } })
      ).map((e) => e.kind);
      expect(kinds).toEqual(['disable', 'enable']);
    });

    it('refuses disable on a pending account and enable on an active one', async () => {
      const p = await createUser('p@example.com', 'learner password', 'pending');
      const a = await createUser('a@example.com', 'learner password', 'active');
      expect((await act(p.id, 'disable')).body).toMatchObject({
        code: 'status_changed',
        currentStatus: 'pending',
      });
      expect((await act(a.id, 'enable')).body).toMatchObject({
        code: 'status_changed',
        currentStatus: 'active',
      });
    });
  });

  describe('US7: set a new password', () => {
    it.each(['active', 'pending', 'disabled'] as const)(
      'replaces the password of a %s account, revokes refresh tokens and keeps the status',
      async (status) => {
        const u = await createUser(`${status}@example.com`, 'old password 1', 'active');
        const signIn = await login(u.email, u.password);
        const refresh = cookieFrom(signIn.headers['set-cookie'] as unknown as string[], 'refresh_token')!;
        await testPrisma().user.update({ where: { id: u.id }, data: { status } });

        const res = await act(u.id, 'password', { password: 'brand new password' });
        expect(res.status).toBe(204);
        const row = await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } });
        expect(row.status).toBe(status);
        expect(await verifyPassword(row.passwordHash, 'brand new password')).toBe(true);
        expect((await http().post('/api/auth/refresh').set('Cookie', refresh)).status).toBe(401);
        if (status === 'active') {
          expect((await login(u.email, 'old password 1')).status).toBe(401);
          expect((await login(u.email, 'brand new password')).status).toBe(200);
        }
        const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'set_password' } });
        expect(audit).toHaveLength(1);
        expect(JSON.stringify(audit)).not.toContain('brand new password');
      },
    );

    it('answers 422 for a too short or too long password', async () => {
      const u = await createUser('x@example.com', 'old password 1');
      const short = await act(u.id, 'password', { password: 'short' });
      expect(short.status).toBe(422);
      expect(short.body.code).toBe('validation_error');
      expect((await act(u.id, 'password', { password: 'x'.repeat(257) })).status).toBe(422);
    });
  });

  describe('spec 004 US2: daily lesson quota (FR-021)', () => {
    const setQuota = (id: string, body: unknown) =>
      http()
        .put(`/api/admin/users/${id}/daily-quota`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send(body as object);
    const learnerAdd = async (email: string, password: string, youtubeId: string) => {
      const token = (await login(email, password)).body.accessToken as string;
      return http().post('/api/videos').set('Authorization', `Bearer ${token}`).send({ url: `https://youtu.be/${youtubeId}` });
    };

    it('lists libraryAccess and dailyLessonQuota (default shows the configured value); the library account is not listed', async () => {
      const u = await createUser('a@example.com', 'some password 1');
      await testPrisma().user.update({ where: { id: u.id }, data: { libraryAccess: true } });
      const res = await list();
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/admin/users');
      expect(res.body.items).toHaveLength(2); // the learner (newest) and the admin
      expect(res.body.items[0]).toMatchObject({
        id: u.id,
        libraryAccess: true,
        dailyLessonQuota: { mode: 'default', value: 1 },
      });
    });

    it('sets custom, unlimited and default; each change is audited with old and new value', async () => {
      const u = await createUser('a@example.com', 'some password 1');

      const custom = await setQuota(u.id, { mode: 'custom', value: 3 });
      expect(custom.status).toBe(200);
      expectMatchesContract(custom, 'PUT', '/admin/users/{id}/daily-quota');
      expect(custom.body).toMatchObject({ id: u.id, dailyLessonQuota: { mode: 'custom', value: 3 } });
      expect(await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({
        dailyLessonQuota: 3,
        dailyLessonQuotaUnlimited: false,
      });

      const unlimited = await setQuota(u.id, { mode: 'unlimited' });
      expect(unlimited.body.dailyLessonQuota).toEqual({ mode: 'unlimited', value: null });
      expect(await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({
        dailyLessonQuota: null,
        dailyLessonQuotaUnlimited: true,
      });

      const zero = await setQuota(u.id, { mode: 'custom', value: 0 });
      expect(zero.body.dailyLessonQuota).toEqual({ mode: 'custom', value: 0 });

      const reset = await setQuota(u.id, { mode: 'default' });
      expect(reset.body.dailyLessonQuota).toEqual({ mode: 'default', value: 1 });
      expect(await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({
        dailyLessonQuota: null,
        dailyLessonQuotaUnlimited: false,
      });

      const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'quota_set' }, orderBy: { at: 'asc' } });
      expect(audit.map((a) => a.detail)).toEqual([
        { before: { mode: 'default' }, after: { mode: 'custom', value: 3 } },
        { before: { mode: 'custom', value: 3 }, after: { mode: 'unlimited' } },
        { before: { mode: 'unlimited' }, after: { mode: 'custom', value: 0 } },
        { before: { mode: 'custom', value: 0 }, after: { mode: 'default' } },
      ]);
      expect(audit[0]).toMatchObject({ outcome: 'ok', targetUserId: u.id });
      expect(audit[0]!.targetEmailMasked).not.toBe('a@example.com');
    });

    it('takes effect on the learner\'s next add', async () => {
      const u = await createUser('a@example.com', 'some password 1');
      expect((await learnerAdd(u.email, u.password, 'aaaaaaaaaaa')).status).toBe(201);
      expect((await learnerAdd(u.email, u.password, 'bbbbbbbbbbb')).body.code).toBe('quota_reached');
      await setQuota(u.id, { mode: 'custom', value: 2 });
      expect((await learnerAdd(u.email, u.password, 'bbbbbbbbbbb')).status).toBe(201);
    });

    it('422 invalid_quota outside 0–1000 or not a whole number; 422 for a malformed body; nothing changes', async () => {
      const u = await createUser('a@example.com', 'some password 1');
      for (const body of [
        { mode: 'custom', value: 1001 },
        { mode: 'custom', value: -1 },
        { mode: 'custom', value: 1.5 },
        { mode: 'custom', value: '3' },
        { mode: 'custom' },
        { mode: 'unlimited', value: 3 },
      ]) {
        const res = await setQuota(u.id, body);
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('invalid_quota');
      }
      expect((await setQuota(u.id, { mode: 'weekly' })).status).toBe(422);
      expect((await setQuota(u.id, { mode: 'default', extra: 1 })).status).toBe(422);
      expect(await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({
        dailyLessonQuota: null,
        dailyLessonQuotaUnlimited: false,
      });
      expect(await testPrisma().auditEvent.count({ where: { kind: 'quota_set' } })).toBe(0);
    });

    it('404 for an unknown id and for the library account; needs an admin session and the Origin', async () => {
      expect((await setQuota(uuidv7(), { mode: 'unlimited' })).status).toBe(404);
      const library = await testPrisma().user.findFirstOrThrow({ where: { kind: 'library' } });
      expect((await setQuota(library.id, { mode: 'unlimited' })).status).toBe(404);
      const u = await createUser('a@example.com', 'some password 1');
      expect(
        (await http().put(`/api/admin/users/${u.id}/daily-quota`).set('Origin', TEST_ORIGIN).send({ mode: 'unlimited' }))
          .status,
      ).toBe(401);
      expect(
        (await http().put(`/api/admin/users/${u.id}/daily-quota`).set('Cookie', cookie).send({ mode: 'unlimited' })).status,
      ).toBe(403);
    });
  });

  describe('spec 004 US3: library access (FR-011)', () => {
    const setAccess = (id: string, body: unknown) =>
      http()
        .put(`/api/admin/users/${id}/library-access`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send(body as object);
    const bearer = (token: string) => `Bearer ${token}`;
    const tokenOf = async (email: string, password: string) => (await login(email, password)).body.accessToken as string;
    const libraryIds = async (token: string) =>
      (await http().get('/api/videos').query({ origin: 'library' }).set('Authorization', bearer(token))).body.map(
        (v: { id: string }) => v.id,
      );

    async function seedLibraryLesson() {
      const library = await testPrisma().user.findFirstOrThrow({ where: { kind: 'library' } });
      const lesson = await seedFixtureLesson(testPrisma(), library.id);
      await testPrisma().video.update({ where: { id: lesson.videoId }, data: { origin: 'admin_link' } });
      return lesson;
    }

    it('turns access on and off with one audit row each; takes effect on the learner\'s next request', async () => {
      const u = await createUser('a@example.com', 'some password 1');
      const lesson = await seedLibraryLesson();
      const token = await tokenOf(u.email, u.password);
      expect(await libraryIds(token)).toEqual([]);

      const on = await setAccess(u.id, { enabled: true });
      expect(on.status).toBe(200);
      expectMatchesContract(on, 'PUT', '/admin/users/{id}/library-access');
      expect(on.body).toMatchObject({ id: u.id, libraryAccess: true });
      // the same access token: the flag is read on every request
      expect(await libraryIds(token)).toEqual([lesson.videoId]);

      const off = await setAccess(u.id, { enabled: false });
      expect(off.status).toBe(200);
      expect(off.body.libraryAccess).toBe(false);
      expect(await libraryIds(token)).toEqual([]);
      const lessonRes = await http().get(`/api/videos/${lesson.videoId}/lesson`).set('Authorization', bearer(token));
      expect(lessonRes.status).toBe(404);

      const audit = await testPrisma().auditEvent.findMany({
        where: { kind: { in: ['library_access_on', 'library_access_off'] } },
        orderBy: { at: 'asc' },
      });
      expect(audit.map((a) => [a.kind, a.outcome, a.targetUserId, a.detail])).toEqual([
        ['library_access_on', 'ok', u.id, { enabled: true }],
        ['library_access_off', 'ok', u.id, { enabled: false }],
      ]);
      expect(audit[0]!.targetEmailMasked).toBe('a***@example.com');
    });

    it('off keeps lesson progress and attempts; on shows them again', async () => {
      const u = await createUser('a@example.com', 'some password 1');
      const lesson = await seedLibraryLesson();
      const segmentId = lesson.segmentIds[0]!;
      const token = await tokenOf(u.email, u.password);
      await setAccess(u.id, { enabled: true });

      const session = await http().post('/api/sessions').set('Authorization', bearer(token)).send({ videoId: lesson.videoId });
      expect(session.status).toBe(201);
      const attempt = await http()
        .post('/api/attempts')
        .set('Authorization', bearer(token))
        .send({ sessionId: session.body.id, segmentId });
      expect(attempt.status).toBe(201);
      const finish = await http()
        .post(`/api/attempts/${attempt.body.id}/finish`)
        .set('Authorization', bearer(token))
        .send({ outcome: 'completed', firstSubmitText: FIXTURE_SEGMENTS[0]!.text });
      expect(finish.status).toBe(200);
      const moved = await http()
        .put(`/api/progress/${lesson.videoId}`)
        .set('Authorization', bearer(token))
        .send({ currentSegmentIdx: 1 });
      expect([200, 204]).toContain(moved.status);

      await setAccess(u.id, { enabled: false });
      expect(await testPrisma().lessonProgress.count({ where: { userId: u.id, videoId: lesson.videoId } })).toBe(1);
      expect(await testPrisma().segmentAttempt.count({ where: { segmentId, session: { userId: u.id } } })).toBe(1);

      await setAccess(u.id, { enabled: true });
      const again = await http().get(`/api/videos/${lesson.videoId}/lesson`).set('Authorization', bearer(token));
      expect(again.status).toBe(200);
      expect(again.body.progress.currentSegmentIdx).toBe(1);
      expect(again.body.segmentStatus[0]).toEqual({ segmentId, status: 'completed' });
    });

    it('allows pending learners; 409 status_changed for a disabled learner, and nothing changes', async () => {
      const pending = await createUser('p@example.com', 'some password 1', 'pending');
      expect((await setAccess(pending.id, { enabled: true })).body.libraryAccess).toBe(true);

      const disabled = await createUser('d@example.com', 'some password 1', 'disabled');
      const res = await setAccess(disabled.id, { enabled: true });
      expect(res.status).toBe(409);
      expectMatchesContract(res, 'PUT', '/admin/users/{id}/library-access');
      expect(res.body).toMatchObject({ code: 'status_changed', currentStatus: 'disabled' });
      expect((await testPrisma().user.findUniqueOrThrow({ where: { id: disabled.id } })).libraryAccess).toBe(false);
    });

    it('404 for an unknown id and for the library account; 422 for a bad body; needs an admin session and the Origin', async () => {
      expect((await setAccess(uuidv7(), { enabled: true })).status).toBe(404);
      expect((await setAccess('not-a-uuid', { enabled: true })).status).toBe(404);
      const library = await testPrisma().user.findFirstOrThrow({ where: { kind: 'library' } });
      expect((await setAccess(library.id, { enabled: true })).status).toBe(404);
      expect((await testPrisma().user.findUniqueOrThrow({ where: { id: library.id } })).libraryAccess).toBe(false);

      const u = await createUser('a@example.com', 'some password 1');
      for (const body of [{}, { enabled: 'yes' }, { enabled: true, extra: 1 }]) {
        expect((await setAccess(u.id, body)).status).toBe(422);
      }
      expect(
        (await http().put(`/api/admin/users/${u.id}/library-access`).set('Origin', TEST_ORIGIN).send({ enabled: true })).status,
      ).toBe(401);
      expect(
        (await http().put(`/api/admin/users/${u.id}/library-access`).set('Cookie', cookie).send({ enabled: true })).status,
      ).toBe(403);
      expect((await testPrisma().user.findUniqueOrThrow({ where: { id: u.id } })).libraryAccess).toBe(false);
      expect(await testPrisma().auditEvent.count({ where: { kind: 'library_access_on' } })).toBe(0);
    });

    it('a new sign-up has no library access', async () => {
      const res = await http()
        .post('/api/auth/signup')
        .send({ name: 'New', email: 'new@example.com', password: 'learner password', acceptDataNote: true });
      expect(res.status).toBe(202);
      const row = await testPrisma().user.findUniqueOrThrow({ where: { email: 'new@example.com' } });
      expect(row.libraryAccess).toBe(false);
      const item = (await list()).body.items.find((i: { id: string }) => i.id === row.id);
      expect(item).toMatchObject({ libraryAccess: false });
    });
  });

  describe('spec 005 US1: moderator role (FR-001 to FR-004)', () => {
    const setModerator = (id: string, body: unknown) =>
      http()
        .put(`/api/admin/users/${id}/moderator`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send(body as object);
    const stored = async (id: string) =>
      (await testPrisma().user.findUniqueOrThrow({ where: { id }, select: { role: true } })).role === 'moderator';

    it('turns the role on and off with one audit row each; isModerator is in the row', async () => {
      const u = await createUser('mod@example.com', 'some password 1');

      const on = await setModerator(u.id, { enabled: true });
      expect(on.status).toBe(200);
      expectMatchesContract(on, 'PUT', '/admin/users/{id}/moderator');
      expect(on.body).toMatchObject({ id: u.id, isModerator: true, status: 'active' });
      expect(await stored(u.id)).toBe(true);
      // turning it on again is allowed (idempotent)
      expect((await setModerator(u.id, { enabled: true })).status).toBe(200);

      const off = await setModerator(u.id, { enabled: false });
      expect(off.status).toBe(200);
      expectMatchesContract(off, 'PUT', '/admin/users/{id}/moderator');
      expect(off.body.isModerator).toBe(false);
      expect(await stored(u.id)).toBe(false);

      const audit = await testPrisma().auditEvent.findMany({
        where: { kind: { in: ['moderator_on', 'moderator_off'] } },
        orderBy: { at: 'asc' },
      });
      expect(audit.map((a) => [a.kind, a.outcome, a.targetUserId, a.detail])).toEqual([
        ['moderator_on', 'ok', u.id, {}],
        ['moderator_on', 'ok', u.id, {}],
        ['moderator_off', 'ok', u.id, {}],
      ]);
      expect(audit[0]!.adminId).not.toBeNull();
      expect(audit[0]!.targetEmailMasked).toBe('m***@example.com');
      expect(JSON.stringify(audit)).not.toContain('mod@example.com');
    });

    it.each(['pending', 'disabled'] as const)('409 not_active when turning the role on for a %s account; nothing changes', async (status) => {
      const u = await createUser(`${status}@example.com`, 'some password 1', status);
      const res = await setModerator(u.id, { enabled: true });
      expect(res.status).toBe(409);
      expectMatchesContract(res, 'PUT', '/admin/users/{id}/moderator');
      expect(res.body.code).toBe('not_active');
      expect(await stored(u.id)).toBe(false);
      expect(await testPrisma().auditEvent.count({ where: { kind: 'moderator_on', outcome: 'ok' } })).toBe(0);
    });

    it('keeps the flag when the account is disabled, and allows turning it off then', async () => {
      const u = await createUser('mod@example.com', 'some password 1');
      await setModerator(u.id, { enabled: true });
      const disabled = await act(u.id, 'disable');
      expect(disabled.status).toBe(200);
      expect(disabled.body).toMatchObject({ status: 'disabled', isModerator: true });
      expect(await stored(u.id)).toBe(true);
      const enabled = await act(u.id, 'enable');
      expect(enabled.body).toMatchObject({ status: 'active', isModerator: true });

      await act(u.id, 'disable');
      const off = await setModerator(u.id, { enabled: false });
      expect(off.status).toBe(200);
      expect(off.body).toMatchObject({ status: 'disabled', isModerator: false });
    });

    it('lists isModerator on every row and filters with ?moderator=true|false', async () => {
      const a = await createUser('a@example.com', 'some password 1');
      const b = await createUser('b@example.com', 'some password 1');
      await createUser('c@example.com', 'some password 1', 'pending');
      await setModerator(a.id, { enabled: true });

      const all = await list();
      expectMatchesContract(all, 'GET', '/admin/users');
      expect(
        Object.fromEntries(all.body.items.map((u: { email: string; isModerator: boolean }) => [u.email, u.isModerator])),
      ).toEqual({ 'admin@example.com': false, 'a@example.com': true, 'b@example.com': false, 'c@example.com': false });

      const mods = await list({ moderator: 'true' });
      expect(mods.status).toBe(200);
      expectMatchesContract(mods, 'GET', '/admin/users');
      expect(mods.body.items.map((u: { id: string }) => u.id)).toEqual([a.id]);
      expect(mods.body.total).toBe(1);
      expect(mods.body.pendingCount).toBe(1);

      const others = await list({ moderator: 'false', status: 'active' });
      expect(others.body.items.map((u: { id: string }) => u.id)).toEqual([b.id, adminId]);
      expect((await list({ moderator: 'yes' })).status).toBe(422);
    });

    it('404 for an unknown id and for the library account; 422 for a bad body; needs an admin session and the Origin', async () => {
      expect((await setModerator(uuidv7(), { enabled: true })).status).toBe(404);
      expect((await setModerator('not-a-uuid', { enabled: true })).status).toBe(404);
      const library = await testPrisma().user.findFirstOrThrow({ where: { kind: 'library' } });
      expect((await setModerator(library.id, { enabled: true })).status).toBe(404);

      const u = await createUser('a@example.com', 'some password 1');
      for (const body of [{}, { enabled: 'yes' }, { enabled: true, extra: 1 }]) {
        expect((await setModerator(u.id, body)).status).toBe(422);
      }
      expect(
        (await http().put(`/api/admin/users/${u.id}/moderator`).set('Origin', TEST_ORIGIN).send({ enabled: true })).status,
      ).toBe(401);
      expect(
        (await http().put(`/api/admin/users/${u.id}/moderator`).set('Cookie', cookie).send({ enabled: true })).status,
      ).toBe(403);
      // a learner token never reaches /admin/* (Principle III), even a moderator's
      await setModerator(u.id, { enabled: true });
      const token = (await login(u.email, u.password)).body.accessToken as string;
      expect(
        (await http().put(`/api/admin/users/${u.id}/moderator`).set('Origin', TEST_ORIGIN).set('Authorization', `Bearer ${token}`).send({ enabled: false })).status,
      ).toBe(401);
      expect(await stored(u.id)).toBe(true);
      expect(await testPrisma().auditEvent.count({ where: { kind: { in: ['moderator_on', 'moderator_off'] } } })).toBe(1);
    });
  });
});
