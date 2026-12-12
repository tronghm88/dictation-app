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

  describe('spec 003 sign-up and status codes', () => {
    it('declares POST /auth/signup with a strict 202 body', () => {
      expect(validateResponse('POST', '/auth/signup', 202, { status: 'pending' }).valid).toBe(true);
      expect(validateResponse('POST', '/auth/signup', 202, { status: 'active' }).valid).toBe(false);
      expect(validateResponse('POST', '/auth/signup', 202, { status: 'pending', userId: 'x' }).valid).toBe(false);
    });

    it('declares the 404, 422 and 429 problems of sign-up', () => {
      const problem = { type: 'urn:dictation:problem:x', title: 't', status: 404 };
      for (const status of [404, 422, 429]) {
        expect(validateResponse('POST', '/auth/signup', status, { ...problem, status }, 'application/problem+json').valid).toBe(
          true,
        );
      }
    });

    it('declares 403 on login and device confirm, and 409 on adding a video', () => {
      const p = (status: number) => ({ type: 'urn:dictation:problem:x', title: 't', status });
      expect(validateResponse('POST', '/auth/login', 403, p(403), 'application/problem+json').valid).toBe(true);
      expect(validateResponse('POST', '/auth/device/confirm', 403, p(403), 'application/problem+json').valid).toBe(true);
      expect(validateResponse('POST', '/videos', 409, p(409), 'application/problem+json').valid).toBe(true);
    });
  });
});
