import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter';
import { SignupRateLimiter } from '../../src/auth/signup-rate-limiter';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

const PASSWORD = 'a fine password';

describe('POST /api/auth/signup (spec 003 US1, US2)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const signup = (body: Record<string, unknown>) => http().post('/api/auth/signup').send(body);
  const valid = (email: string) => ({ name: 'Windy', email, password: PASSWORD, acceptDataNote: true });

  beforeAll(async () => {
    app = await createTestApp({ SIGNUP_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    app.get(SignupRateLimiter).reset();
    app.get(LoginRateLimiter).reset();
  });

  describe('US1: ask for an account', () => {
    it('creates a pending account and does not sign the person in', async () => {
      const res = await signup(valid('new@example.com'));
      expect(res.status).toBe(202);
      expectMatchesContract(res, 'POST', '/auth/signup');
      expect(res.body).toEqual({ status: 'pending' });
      expect(res.headers['set-cookie']).toBeUndefined();

      const user = await testPrisma().user.findUniqueOrThrow({ where: { email: 'new@example.com' } });
      expect(user.status).toBe('pending');
      expect(user.dataNoteVersion).toBe('2026-12-2');
      expect(user.dataNoteAcceptedAt).toBeInstanceOf(Date);
      expect(user.lastSignInAt).toBeNull();
      // FR-008: default settings
      expect(user.timezone).toBe('Asia/Ho_Chi_Minh');
      expect(user.settings).toEqual({});
      // fast 20261219-113633: the name asked at sign-up
      expect(user.displayName).toBe('Windy');
    });

    it('stores the name trimmed; the same name may be used twice (fast 20261219-113633)', async () => {
      expect((await signup({ ...valid('a@example.com'), name: '  Windy H  ' })).status).toBe(202);
      expect((await signup({ ...valid('b@example.com'), name: 'Windy H' })).status).toBe(202);
      const names = (await testPrisma().user.findMany({ where: { kind: 'learner' }, orderBy: { email: 'asc' } })).map(
        (u) => u.displayName,
      );
      expect(names).toEqual(['Windy H', 'Windy H']);
    });

    it('does not write the name into the audit row (fast 20261219-113633)', async () => {
      await signup({ ...valid('new@example.com'), name: 'Zyxwvu' });
      expect(JSON.stringify(await testPrisma().auditEvent.findMany())).not.toContain('Zyxwvu');
    });

    it('stores the email trimmed and lower-cased (FR-003)', async () => {
      const res = await signup(valid('  New@Example.com '));
      expect(res.status).toBe(202);
      const rows = await testPrisma().user.findMany({ where: { kind: 'learner' } });
      expect(rows.map((u) => u.email)).toEqual(['new@example.com']);
    });

    it('writes one audit row without the email', async () => {
      await signup(valid('new@example.com'));
      const events = await testPrisma().auditEvent.findMany();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ kind: 'signup', outcome: 'created', targetEmailMasked: null });
      expect(JSON.stringify(events)).not.toContain('new@example.com');
      expect(JSON.stringify(events)).not.toContain(PASSWORD);
    });

    it('answers 404 signup_closed and creates nothing when sign-up is switched off', async () => {
      const closed = await createTestApp();
      try {
        const res = await request(closed.getHttpServer())
          .post('/api/auth/signup')
          .send(valid('new@example.com'));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('signup_closed');
        expect(await testPrisma().user.count({ where: { kind: 'learner' } })).toBe(0);
      } finally {
        await closed.close();
      }
    });
  });

  describe('US2: wrong input, duplicates and floods', () => {
    it.each(['active', 'pending', 'disabled'] as const)(
      'gives the same answer for an existing %s account and changes nothing (FR-005, FR-010)',
      async (status) => {
        const existing = await createUser('owner@example.com', 'the old password', status);
        const before = await testPrisma().user.findUniqueOrThrow({ where: { id: existing.id } });

        const fresh = await signup(valid('someone@example.com'));
        const dup = await signup(valid('Owner@Example.com'));
        expect(dup.status).toBe(fresh.status);
        expect(dup.body).toEqual(fresh.body);
        expect(dup.headers['set-cookie']).toBeUndefined();

        const after = await testPrisma().user.findUniqueOrThrow({ where: { id: existing.id } });
        expect(after).toEqual(before);
        expect(await testPrisma().user.count({ where: { email: 'owner@example.com' } })).toBe(1);
        const outcomes = (await testPrisma().auditEvent.findMany({ orderBy: { at: 'asc' } })).map(
          (e) => e.outcome,
        );
        expect(outcomes).toEqual(['created', 'duplicate']);
      },
    );

    it('creates exactly one account from 20 parallel sign-ups with the same email (SC-006)', async () => {
      const limiter = app.get(SignupRateLimiter);
      jest.spyOn(limiter, 'retryAfterS').mockReturnValue(0);
      try {
        const emails = Array.from({ length: 20 }, (_, i) =>
          i % 2 ? 'Race@Example.com' : 'race@example.com',
        );
        const results = await Promise.all(emails.map((e) => signup(valid(e))));
        expect(results.every((r) => r.status === 202)).toBe(true);
        expect(await testPrisma().user.count({ where: { kind: 'learner' } })).toBe(1);
      } finally {
        jest.restoreAllMocks();
      }
    });

    it.each([
      [
        'a bad email',
        { name: 'Windy', email: 'not-an-email', password: PASSWORD, acceptDataNote: true },
        '/email',
        'format',
      ],
      [
        'a short password',
        { name: 'Windy', email: 'a@example.com', password: 'short', acceptDataNote: true },
        '/password',
        'minLength',
      ],
      [
        'a long password',
        { name: 'Windy', email: 'a@example.com', password: 'x'.repeat(257), acceptDataNote: true },
        '/password',
        'maxLength',
      ],
      [
        'a long email',
        { name: 'Windy', email: `${'a'.repeat(310)}@example.com`, password: PASSWORD, acceptDataNote: true },
        '/email',
        'maxLength',
      ],
      [
        'the note not accepted',
        { name: 'Windy', email: 'a@example.com', password: PASSWORD, acceptDataNote: false },
        '/acceptDataNote',
        'const',
      ],
      ['the note missing', { name: 'Windy', email: 'a@example.com', password: PASSWORD }, '/', 'required'],
      [
        'an extra member',
        { name: 'Windy', email: 'a@example.com', password: PASSWORD, acceptDataNote: true, admin: true },
        '/',
        'additionalProperties',
      ],
      // fast 20261219-113633: name rule
      ['the name missing', { email: 'a@example.com', password: PASSWORD, acceptDataNote: true }, '/', 'required'],
      [
        'an empty name',
        { name: '', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'minLength',
      ],
      [
        'a name of spaces only',
        { name: '   ', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'minLength',
      ],
      [
        'a 31-character name',
        { name: 'a'.repeat(31), email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'maxLength',
      ],
      [
        'a name with an accent',
        { name: 'Hoàng', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'pattern',
      ],
      [
        'a name with a symbol',
        { name: 'Windy_H', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'pattern',
      ],
      [
        'a name with two spaces in a row',
        { name: 'Windy  H', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'pattern',
      ],
      [
        'a name with an emoji',
        { name: 'ab\u{1F600}', email: 'a@example.com', password: PASSWORD, acceptDataNote: true },
        '/name',
        'pattern',
      ],
    ])('rejects %s with 422 and creates nothing', async (_name, body, path, keyword) => {
      const res = await signup(body);
      expect(res.status).toBe(422);
      expectMatchesContract(res, 'POST', '/auth/signup');
      expect(res.body.code).toBe('validation_error');
      expect(res.body.errors).toEqual(expect.arrayContaining([expect.objectContaining({ path, keyword })]));
      expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
      expect(await testPrisma().user.count({ where: { kind: 'learner' } })).toBe(0);
      const events = await testPrisma().auditEvent.findMany();
      expect(events.map((e) => e.outcome)).toEqual(['invalid']);
    });

    it('refuses the 6th attempt from one address in 15 minutes with 429 and Retry-After (FR-011)', async () => {
      for (let i = 0; i < 5; i += 1) {
        expect((await signup(valid(`user${i}@example.com`))).status).toBe(202);
      }
      const limited = await signup(valid('user5@example.com'));
      expect(limited.status).toBe(429);
      expectMatchesContract(limited, 'POST', '/auth/signup');
      expect(limited.body.code).toBe('too_many_signup_attempts');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(await testPrisma().user.count({ where: { email: 'user5@example.com' } })).toBe(0);
      const last = await testPrisma().auditEvent.findFirst({ orderBy: { at: 'desc' } });
      expect(last?.outcome).toBe('rate_limited');
    });

    it('also counts invalid attempts towards the limit', async () => {
      for (let i = 0; i < 5; i += 1) expect((await signup({ email: 'bad' })).status).toBe(422);
      expect((await signup(valid('late@example.com'))).status).toBe(429);
    });
  });
});
