import { validateResponse } from './openapi-validator';

const user = {
  id: '0193b6a0-0000-7000-8000-000000000000',
  // fast 20261219-113633 (spec 003 FR-030 changed 2026-12-19)
  name: null,
  email: 'a@example.com',
  status: 'pending',
  createdAt: '2026-12-12T08:00:00Z',
  lastSignInAt: null,
  // spec 004 FR-011, FR-021 (contracts/admin-api-delta.md)
  libraryAccess: false,
  // spec 013 FR-035
  aiEnabled: false,
  // spec 005 FR-001, FR-004
  isModerator: false,
  isAdmin: false,
  dailyLessonQuota: { mode: 'default', value: 1 },
};

describe('admin api contract (spec 003 FR-032, spec 004 FR-011/FR-021)', () => {
  it('AdminUser has exactly id, name, email, status, createdAt, lastSignInAt, libraryAccess, aiEnabled, isModerator, isAdmin, dailyLessonQuota', () => {
    const page = { items: [user], page: 1, pageSize: 50, total: 1, pendingCount: 1 };
    expect(validateResponse('GET', '/admin/users', 200, page).valid).toBe(true);
    expect(
      validateResponse('GET', '/admin/users', 200, { ...page, items: [{ ...user, videoCount: 3 }] }).valid,
    ).toBe(false);
    const { lastSignInAt: _dropped, ...missing } = user;
    expect(validateResponse('GET', '/admin/users', 200, { ...page, items: [missing] }).valid).toBe(false);
    const { name: _noName, ...noName } = user;
    expect(validateResponse('GET', '/admin/users', 200, { ...page, items: [noName] }).valid).toBe(false);
    expect(validateResponse('GET', '/admin/users', 200, { ...page, items: [{ ...user, name: 'Windy' }] }).valid).toBe(true);
  });

  it('libraryAccess and dailyLessonQuota are required on every user item (spec 004 FR-011/FR-021)', () => {
    const page = (item: object) => ({ items: [item], page: 1, pageSize: 50, total: 1, pendingCount: 0 });
    const { libraryAccess: _a, ...noAccess } = user;
    const { dailyLessonQuota: _q, ...noQuota } = user;
    expect(validateResponse('GET', '/admin/users', 200, page(noAccess)).valid).toBe(false);
    expect(validateResponse('GET', '/admin/users', 200, page(noQuota)).valid).toBe(false);
    expect(validateResponse('PUT', '/admin/users/{id}/library-access', 200, noAccess).valid).toBe(false);
    expect(validateResponse('PUT', '/admin/users/{id}/library-access', 200, { ...user, libraryAccess: true }).valid).toBe(
      true,
    );
    expect(validateResponse('POST', '/admin/users/{id}/approve', 200, noQuota).valid).toBe(false);
  });

  it('isModerator is a required boolean on every user item and on the moderator action (spec 005 FR-004)', () => {
    const page = (item: object) => ({ items: [item], page: 1, pageSize: 50, total: 1, pendingCount: 0 });
    const { isModerator: _m, ...noRole } = user;
    expect(validateResponse('GET', '/admin/users', 200, page(noRole)).valid).toBe(false);
    expect(validateResponse('GET', '/admin/users', 200, page({ ...user, isModerator: 'yes' })).valid).toBe(false);
    expect(validateResponse('PUT', '/admin/users/{id}/moderator', 200, { ...user, isModerator: true }).valid).toBe(true);
    expect(validateResponse('PUT', '/admin/users/{id}/moderator', 200, noRole).valid).toBe(false);
    expect(validateResponse('POST', '/admin/users/{id}/disable', 200, noRole).valid).toBe(false);
  });

  it('aiEnabled is a required boolean on every user item and on the AI access action (spec 013 FR-035)', () => {
    const page = (item: object) => ({ items: [item], page: 1, pageSize: 50, total: 1, pendingCount: 0 });
    const { aiEnabled: _ai, ...noFlag } = user;
    expect(validateResponse('GET', '/admin/users', 200, page(noFlag)).valid).toBe(false);
    expect(validateResponse('GET', '/admin/users', 200, page({ ...user, aiEnabled: 'yes' })).valid).toBe(false);
    expect(validateResponse('PUT', '/admin/users/{id}/ai-access', 200, { ...user, aiEnabled: true }).valid).toBe(true);
    expect(validateResponse('PUT', '/admin/users/{id}/ai-access', 200, noFlag).valid).toBe(false);
  });

  it('dailyLessonQuota is { mode: default | custom | unlimited, value: 0–1000 | null } and nothing else', () => {
    const page = (q: unknown) => ({ items: [{ ...user, dailyLessonQuota: q }], page: 1, pageSize: 50, total: 1, pendingCount: 0 });
    for (const q of [
      { mode: 'default', value: 1 },
      { mode: 'custom', value: 0 },
      { mode: 'custom', value: 1000 },
      { mode: 'unlimited', value: null },
    ]) {
      expect(validateResponse('GET', '/admin/users', 200, page(q)).valid).toBe(true);
    }
    for (const q of [
      { mode: 'weekly', value: 1 },
      { mode: 'custom', value: 1001 },
      { mode: 'custom' },
      { mode: 'custom', value: 3, extra: true },
    ]) {
      expect(validateResponse('GET', '/admin/users', 200, page(q)).valid).toBe(false);
    }
  });

  it('the page has exactly items, page, pageSize, total, pendingCount', () => {
    const page = { items: [], page: 1, pageSize: 50, total: 0, pendingCount: 0 };
    expect(validateResponse('GET', '/admin/users', 200, { ...page, extra: 1 }).valid).toBe(false);
  });

  it('declares the actions with their success and 409 answers', () => {
    for (const action of ['approve', 'disable', 'enable']) {
      expect(
        validateResponse('POST', `/admin/users/{id}/${action}`, 200, { ...user, status: 'active' }).valid,
      ).toBe(true);
    }
    const conflict = {
      type: 'urn:dictation:problem:status_changed',
      title: 't',
      status: 409,
      currentStatus: 'active',
    };
    expect(
      validateResponse('POST', '/admin/users/{id}/approve', 409, conflict, 'application/problem+json').valid,
    ).toBe(true);
  });

  it('declares PUT daily-quota: 200 user item, 422 invalid_quota', () => {
    const updated = { ...user, status: 'active', dailyLessonQuota: { mode: 'custom', value: 3 } };
    expect(validateResponse('PUT', '/admin/users/{id}/daily-quota', 200, updated).valid).toBe(true);
    const invalid = { type: 'urn:dictation:problem:invalid_quota', title: 't', status: 422, code: 'invalid_quota' };
    expect(
      validateResponse('PUT', '/admin/users/{id}/daily-quota', 422, invalid, 'application/problem+json').valid,
    ).toBe(true);
  });
});
