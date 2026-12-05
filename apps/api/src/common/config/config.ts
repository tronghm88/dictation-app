/**
 * Server configuration: environment variables (validated at start-up) plus the server-side
 * defaults of data-model.md §7 (Principle VII). Learning-logic defaults live in
 * packages/grading/src/config.ts.
 *
 * Errors name the variables only; values are never logged or put in error messages.
 */

export const AI_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** Server-side defaults from data-model.md §7. */
export interface ServerDefaults {
  jobs: { stuckAfterH: number; maxAttempts: number };
  worker: { dailyVideoLimit: number };
  segmentation: { pauseS: number; maxWords: number; maxSeconds: number };
  asr: { lowConfidenceScore: number };
  reports: { topErrorPairs: number; practiceSentences: number };
  deviceAuth: { userCodeTtlS: number; pollIntervalS: number };
}

export const SERVER_DEFAULTS: Readonly<ServerDefaults> = Object.freeze({
  jobs: { stuckAfterH: 2, maxAttempts: 3 },
  worker: { dailyVideoLimit: 1 },
  segmentation: { pauseS: 0.6, maxWords: 15, maxSeconds: 8 },
  asr: { lowConfidenceScore: 0.5 },
  reports: { topErrorPairs: 20, practiceSentences: 5 },
  // device flow (research R5): 10-minute user code, worker polls every 5 s
  deviceAuth: { userCodeTtlS: 600, pollIntervalS: 5 },
});

export interface AppConfig {
  port: number;
  databaseUrl: string;
  auth: {
    jwtAccessSecret: string;
    accessTokenTtlS: number;
    refreshTokenTtlDays: number;
    cookieSecure: boolean;
    loginRateLimit: { max: number; windowS: number };
  };
  webPublicUrl: string;
  ai: {
    enabled: boolean;
    provider?: AiProvider;
    model?: string;
    apiKey?: string;
    timeoutMs: number;
    maxOutputTokens: number;
  };
  defaults: ServerDefaults;
}

export class ConfigError extends Error {
  constructor(
    readonly missing: string[],
    readonly invalid: string[],
  ) {
    const parts: string[] = [];
    if (missing.length) parts.push(`missing required environment variables: ${missing.join(', ')}`);
    if (invalid.length) parts.push(`invalid environment variables: ${invalid.join(', ')}`);
    super(`Configuration error: ${parts.join('; ')}`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): AppConfig {
  const missing: string[] = [];
  const invalid: string[] = [];

  const str = (name: string): string | undefined => {
    const v = env[name];
    return v === undefined || v.trim() === '' ? undefined : v.trim();
  };
  const required = (name: string): string => {
    const v = str(name);
    if (v === undefined) missing.push(name);
    return v ?? '';
  };
  const int = (name: string, def: number, min = 1): number => {
    const v = str(name);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min) {
      invalid.push(`${name} (integer >= ${min})`);
      return def;
    }
    return n;
  };
  const bool = (name: string, def: boolean): boolean => {
    const v = str(name)?.toLowerCase();
    if (v === undefined) return def;
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    invalid.push(`${name} (true|false)`);
    return def;
  };

  const databaseUrl = required('DATABASE_URL');
  const jwtAccessSecret = required('JWT_ACCESS_SECRET');
  if (jwtAccessSecret && jwtAccessSecret.length < 32) invalid.push('JWT_ACCESS_SECRET (at least 32 characters)');

  const webPublicUrl = (str('WEB_PUBLIC_URL') ?? 'http://localhost:5173').replace(/\/+$/, '');
  if (!/^https?:\/\/\S+$/.test(webPublicUrl)) invalid.push('WEB_PUBLIC_URL (http or https URL)');

  const aiEnabled = bool('AI_REPORTS_ENABLED', false);
  let provider: AiProvider | undefined;
  let model: string | undefined;
  let apiKey: string | undefined;
  if (aiEnabled) {
    const p = required('AI_PROVIDER');
    if (p && !(AI_PROVIDERS as readonly string[]).includes(p)) invalid.push(`AI_PROVIDER (${AI_PROVIDERS.join('|')})`);
    else if (p) provider = p as AiProvider;
    model = required('AI_MODEL') || undefined;
    apiKey = required('AI_API_KEY') || undefined;
  }

  const config: AppConfig = {
    port: int('PORT', 3000),
    databaseUrl,
    auth: {
      jwtAccessSecret,
      accessTokenTtlS: int('ACCESS_TOKEN_TTL_S', 900),
      refreshTokenTtlDays: int('REFRESH_TOKEN_TTL_DAYS', 30),
      cookieSecure: bool('COOKIE_SECURE', true),
      loginRateLimit: { max: int('LOGIN_RATE_LIMIT_MAX', 5), windowS: int('LOGIN_RATE_LIMIT_WINDOW_S', 900) },
    },
    webPublicUrl,
    ai: {
      enabled: aiEnabled,
      provider,
      model,
      apiKey,
      timeoutMs: int('AI_TIMEOUT_MS', 60000),
      maxOutputTokens: int('AI_MAX_OUTPUT_TOKENS', 4000),
    },
    defaults: structuredClone(SERVER_DEFAULTS) as ServerDefaults,
  };

  if (missing.length || invalid.length) throw new ConfigError(missing, invalid);
  return config;
}
