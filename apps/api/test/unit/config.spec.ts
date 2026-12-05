import { ConfigError, SERVER_DEFAULTS, loadConfig } from '../../src/common/config/config';

const SECRET = 'unit-test-secret-value-0123456789abcdef';
const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db', JWT_ACCESS_SECRET: SECRET };

describe('loadConfig', () => {
  it('applies defaults (data-model.md §7, research R5)', () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3000);
    expect(c.auth).toMatchObject({
      accessTokenTtlS: 900,
      refreshTokenTtlDays: 30,
      cookieSecure: true,
      loginRateLimit: { max: 5, windowS: 900 },
    });
    expect(c.webPublicUrl).toBe('http://localhost:5173');
    expect(c.ai).toMatchObject({ enabled: false, timeoutMs: 60000, maxOutputTokens: 4000 });
    expect(c.defaults.jobs).toEqual({ stuckAfterH: 2, maxAttempts: 3 });
    expect(c.defaults.worker.dailyVideoLimit).toBe(1);
    expect(c.defaults).toEqual(SERVER_DEFAULTS);
  });

  it('fails fast listing the names of all missing variables', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({});
    } catch (e) {
      expect((e as ConfigError).missing).toEqual(['DATABASE_URL', 'JWT_ACCESS_SECRET']);
    }
  });

  it('never puts secret values in the error message', () => {
    const env = { ...base, JWT_ACCESS_SECRET: 'short-secret', AI_REPORTS_ENABLED: 'true', AI_PROVIDER: 'nope', AI_API_KEY: 'sk-very-secret' };
    let message = '';
    try {
      loadConfig(env);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('JWT_ACCESS_SECRET');
    expect(message).toContain('AI_PROVIDER');
    expect(message).toContain('AI_MODEL');
    expect(message).not.toContain('short-secret');
    expect(message).not.toContain('sk-very-secret');
    expect(message).not.toContain('postgresql://');
  });

  it('requires AI settings only when AI reports are enabled', () => {
    const c = loadConfig({ ...base, AI_REPORTS_ENABLED: 'true', AI_PROVIDER: 'anthropic', AI_MODEL: 'm', AI_API_KEY: 'k' });
    expect(c.ai).toMatchObject({ enabled: true, provider: 'anthropic', model: 'm' });
  });

  it('rejects invalid numbers and booleans by name', () => {
    expect(() => loadConfig({ ...base, PORT: 'abc', COOKIE_SECURE: 'maybe' })).toThrow(/PORT.*COOKIE_SECURE/);
  });
});
