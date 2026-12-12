import { validateResponse } from './openapi-validator';

const user = {
  id: '0193b6a0-0000-7000-8000-000000000000',
  email: 'a@example.com',
  status: 'pending',
  createdAt: '2026-12-12T08:00:00Z',
  lastSignInAt: null,
};

describe('admin api contract (spec 003 FR-032)', () => {
  it('AdminUser has exactly id, email, status, createdAt, lastSignInAt', () => {
    const page = { items: [user], page: 1, pageSize: 50, total: 1, pendingCount: 1 };
    expect(validateResponse('GET', '/admin/users', 200, page).valid).toBe(true);
    expect(
      validateResponse('GET', '/admin/users', 200, { ...page, items: [{ ...user, videoCount: 3 }] }).valid,
    ).toBe(false);
    const { lastSignInAt: _dropped, ...missing } = user;
    expect(validateResponse('GET', '/admin/users', 200, { ...page, items: [missing] }).valid).toBe(false);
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
});
