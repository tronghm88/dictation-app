import { validateResponse } from './openapi-validator';

describe('OpenAPI contract helper', () => {
  it('accepts a valid /auth/login 200 body', () => {
    const r = validateResponse('POST', '/auth/login', 200, { accessToken: 'eyJ...', expiresIn: 900 });
    expect(r).toEqual({ valid: true, errors: [] });
  });

  it('rejects a /auth/login 200 body with wrong types', () => {
    const r = validateResponse('POST', '/auth/login', 200, { accessToken: 123, expiresIn: '900' });
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.instancePath).sort()).toEqual(['/accessToken', '/expiresIn']);
  });

  it('resolves shared problem responses ($ref) for 401 and 429', () => {
    const problem = { type: 'about:blank', title: 'Unauthorized', status: 401, detail: 'Wrong email or password' };
    expect(validateResponse('POST', '/auth/login', 401, problem, 'application/problem+json').valid).toBe(true);
    expect(
      validateResponse('POST', '/auth/login', 429, { ...problem, status: '429' }, 'application/problem+json').valid,
    ).toBe(false);
  });

  it('checks list responses with $ref items and formats', () => {
    const ok = [{ id: '01936f6e-7a10-7000-8000-000000000001', name: 'Mac mini', lastSeenAt: null, revokedAt: null }];
    expect(validateResponse('GET', '/devices', 200, ok).valid).toBe(true);
    expect(validateResponse('GET', '/devices', 200, [{ ...ok[0], id: 'not-a-uuid' }]).valid).toBe(false);
  });

  it('treats a declared empty response as body-less', () => {
    expect(validateResponse('POST', '/auth/logout', 204, {}).valid).toBe(true);
    expect(validateResponse('POST', '/auth/logout', 204, { a: 1 }).valid).toBe(false);
  });

  it('fails loudly for an undeclared operation or status', () => {
    expect(() => validateResponse('GET', '/auth/login', 200, {})).toThrow(/no operation/);
    expect(() => validateResponse('POST', '/auth/login', 500, {})).toThrow(/does not declare status 500/);
  });
});
