/**
 * Server configuration: environment variables (validated at start-up) plus the server-side
 * defaults of data-model.md §7 (Principle VII). Learning-logic defaults live in
 * packages/grading/src/config.ts.
 *
 * Errors name the variables only; values are never logged or put in error messages.
 */

export const AI_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
type CefrLevel = (typeof CEFR_LEVELS)[number];
/** Highest number of questions any quiz setting may ask for. */
const QUIZ_QUESTIONS_CEILING = 20;

/** Server-side defaults from data-model.md §7. */
export interface ServerDefaults {
  jobs: { stuckAfterH: number; maxAttempts: number; reaperIntervalMin: number };
  segmentation: { pauseS: number; maxWords: number; maxSeconds: number };
  asr: { lowConfidenceScore: number };
  reports: {
    topErrorPairs: number;
    practiceSentences: number;
    /** A word pair is a repeated mistake from this many times on (FR-065a). */
    minPairCount: number;
    /** Rule insights (FR-066a, research R12). Shares and accuracy differences are 0–1. */
    insightThresholds: {
      accuracyDelta: number;
      functionWordShare: number;
      inflectionShare: number;
      boundaryShare: number;
      /** Words per second; a faster sentence is "fast speech". */
      fastSpeechRate: number;
      fastSpeechDelta: number;
      /** Fast and other sentences needed each, so one sentence is not a pattern. */
      fastSpeechMinSentences: number;
      consistentDaysPerWeek: number;
    };
    /** AI step (FR-069): tries, wait before the next try, and how often it looks for work. */
    ai: { maxAttempts: number; backoffMin: readonly number[]; intervalS: number };
  };
  /** Statistics page (FR-063): default window and length of the hardest-sentences list. */
  stats: { defaultDays: number; hardestSentences: number };
  /**
   * Study days (FR-070, FR-071), the length of the heatmap, and the fire (spec 010 FR-018): each
   * study day fills `fireRisePercent` of the empty part; missed days cost
   * `(missed / fireFadeDays) ^ fireFadePower` of it. Design choices, not proven values (FR-024).
   */
  streak: {
    minActiveMinutes: number;
    minLessons: number;
    idleGapS: number;
    flushS: number;
    heatmapDays: number;
    fireRisePercent: number;
    fireFadeDays: number;
    fireFadePower: number;
    /** From this many missed days the home page welcomes the learner back (spec 010 FR-030). */
    welcomeAfterMissedDays: number;
    /** Daily goal choices in minutes, ascending, and the one of a learner who never chose (FR-025). */
    goalMinutes: readonly number[];
    defaultGoalMinutes: number;
  };
  /** Days until the next review, by Leitner box 1–5 (F-26); `users.settings.leitner` may override. */
  leitner: { intervalsDays: readonly number[] };
  deviceAuth: { userCodeTtlS: number; pollIntervalS: number };
  /** Learner-facing player values; sent to the web in the lesson's effective config. */
  player: { padMs: number; minRangeS: number };
  /** Videos `queued` or `processing` one learner may have at a time (spec 003 FR-043). */
  videos: { maxWaitingPerUser: number };
  /** Rows per page on the admin user list (spec 003 FR-030). */
  admin: { pageSize: number };
  /**
   * Audio lessons (spec 002 data-model §4): the largest stored playback file, and the lifetimes
   * of presigned play (GET) and upload (PUT) links. Lengths come from the 004 limits, not here.
   */
  audio: { maxBytes: number; urlTtlS: number; uploadUrlTtlS: number };
}

export const SERVER_DEFAULTS: Readonly<ServerDefaults> = Object.freeze({
  // reaper runs every 10 minutes (research R6)
  jobs: { stuckAfterH: 2, maxAttempts: 3, reaperIntervalMin: 10 },
  // about 30 words or 15 s so most spoken sentences stay whole (#20261211-165505; was 15 / 8)
  segmentation: { pauseS: 0.6, maxWords: 30, maxSeconds: 15 },
  asr: { lowConfidenceScore: 0.3 },
  reports: {
    topErrorPairs: 20,
    practiceSentences: 5,
    minPairCount: 2,
    insightThresholds: Object.freeze({
      accuracyDelta: 0.05,
      functionWordShare: 0.2,
      inflectionShare: 0.15,
      boundaryShare: 0.1,
      fastSpeechRate: 3,
      fastSpeechDelta: 0.15,
      fastSpeechMinSentences: 3,
      consistentDaysPerWeek: 5,
    }),
    ai: Object.freeze({ maxAttempts: 3, backoffMin: Object.freeze([1, 5]), intervalS: 60 }),
  },
  stats: { defaultDays: 84, hardestSentences: 10 },
  streak: {
    minActiveMinutes: 10,
    minLessons: 1,
    idleGapS: 120,
    flushS: 60,
    heatmapDays: 365,
    fireRisePercent: 10,
    fireFadeDays: 7,
    fireFadePower: 2,
    welcomeAfterMissedDays: 3,
    goalMinutes: Object.freeze([15, 30, 45]),
    defaultGoalMinutes: 30,
  },
  leitner: { intervalsDays: Object.freeze([1, 2, 4, 8, 16]) },
  // device flow (research R5): 10-minute user code, worker polls every 5 s
  deviceAuth: { userCodeTtlS: 600, pollIntervalS: 5 },
  // sentence padding (F-10, range 150–250 ms) and minimum time-range length (clarification Q4)
  player: { padMs: 200, minRangeS: 0.5 },
  videos: { maxWaitingPerUser: 3 },
  admin: { pageSize: 50 },
  // 50 MB is the store's file size limit (004 research R10); play links 30 min, upload links 15 min
  audio: { maxBytes: 52_428_800, urlTtlS: 1800, uploadUrlTtlS: 900 },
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
  /** Requests per device on `/ingest/*` (Principle III: rate limits on the ingest API). */
  ingestRateLimit: { max: number; windowS: number };
  webPublicUrl: string;
  /** Learner sign-up (spec 003). Off by default until phase B is opened (constitution 4.0.0). */
  signup: { enabled: boolean; rateLimit: { max: number; windowS: number }; dataNoteVersion: string };
  /** A device marked shared prepares jobs of every active account (spec 003 R8). Off by default. */
  sharedWorker: { enabled: boolean };
  /** Admin sessions: idle timeout and maximum age (spec 003 FR-024). */
  admin: { idleTimeoutMin: number; maxSessionH: number };
  /**
   * fast 20261225-074000. `clientId`: OAuth client id of Google sign-in (public); null = off.
   * `adminEmail`: the admin account the api creates at start-up; null = none.
   */
  google: { clientId: string | null };
  adminEmail: string | null;
  /**
   * Express `trust proxy`: which reverse proxy may set X-Forwarded-For (e.g. nginx on the same
   * VPS → `loopback`). `false` = no proxy; the client address is the socket address.
   */
  trustProxy: false | number | string;
  /** Master library switch (spec 004 FR-010). Off by default until opened to a private group. */
  library: { enabled: boolean };
  /** Daily lesson quota per learner (spec 004 research R6); the day starts at 00:00 in `timeZone`. */
  quota: { dailyDefault: number; timeZone: string };
  /** Jobs all workers may claim per quota day (spec 004 research R7). */
  /** `null` = no daily cap (`WORKER_DAILY_JOB_CAP` set but empty; fast 20261225-121500). */
  worker: { dailyJobCap: number | null };
  /**
   * Playlist and channel imports (spec 006 research R4, R10): videos all imports together may
   * start per quota day (read-only in the admin area), and the most videos one import takes.
   */
  playlist: { dailyBudget: number; maxItems: number };
  /** Per-device YouTube cool-down after a limit (spec 006 research R6): first length, longest. */
  youtubeCooldown: { hours: number; maxDays: number };
  /** Dashboard page warnings (spec 006 research R7). */
  dashboard: { workerOfflineWarnMin: number };
  /**
   * `POST /videos/audio` uploads in progress at the same time, all learners together
   * (`LEARNER_UPLOAD_MAX_CONCURRENT`, security review M1); one learner always has at most one.
   */
  uploads: { maxConcurrent: number };
  /** Lesson length and size limits (spec 004 research R9, R15); sent to the worker in payloads. */
  limits: {
    youtubeMaxDurationMin: number;
    learnerAudioMaxMb: number;
    learnerAudioMaxDurationMin: number;
    libraryMaxDurationMin: number;
  };
  /** CEFR level estimate on the worker (spec 004 research R12). */
  levelEstimate: { enabled: boolean; runs: number; maxWords: number };
  /** Listening quiz (spec 007 research R12). Off by default until the quality review passes. */
  quiz: QuizConfig;
  /** Limits, prices and budget of online AI use (spec 013). */
  aiUsage: AiUsageConfig;
  /** Shadowing (spec 008 FR-005): the longest recording; sent to the web with the learner's settings. */
  shadowing: { maxMinutes: number };
  /**
   * Orphan sweep of the audio store (security review follow-up): every `intervalMin` minutes
   * (`0` = off), objects under `audio/` and `uploads/` older than `graceH` hours that no row
   * references are deleted, at most `maxDeletes` per run; `dryRun` only counts them.
   */
  audioSweep: { intervalMin: number; graceH: number; maxDeletes: number; dryRun: boolean };
  /**
   * Lesson editor (spec 005 data-model §9, research R12): flag thresholds and step sizes sent to
   * the editor, and the score under which a saved word is low-confidence (keep equal to the
   * worker's `lowConfidenceScore`).
   */
  editor: EditorConfig;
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

export interface AiUsageConfig {
  /**
   * Per user and day. `null` = no limit configured (the variable is set and empty): the feature is
   * off; for `all_calls`, every online AI is off (spec 013 FR-002).
   */
  limits: { all_calls: number | null; writing_review: number | null; report_comments: number | null };
  /** All accounts together, calls a day (FR-036); `null` = every online AI is off. */
  appCallsPerDay: number | null;
  /** US dollars per million tokens, by model name (FR-018). */
  prices: Record<string, { in: number; out: number }>;
  /** Monthly budget in US dollars; `null` = no warnings (FR-030). */
  budgetUsd: number | null;
  warnPercent: number;
  /** The expected cost of the month is shown from this day on (FR-024). */
  forecastFromDay: number;
  /** Days of use behind the average cost of the highest possible month (FR-025). */
  maxCostWindowDays: number;
}

export interface QuizConfig {
  enabled: boolean;
  /** Listens of the whole lesson before submitting. */
  maxListens: number;
  /** Replays of short parts after the last listen, for one try. */
  maxShortPlays: number;
  shortPartMinS: number;
  shortPartMaxS: number;
  /** Speeds of the later listens and of short parts, ascending; the first listen is 1x. */
  laterSpeeds: number[];
  /** Base number of questions: the first row whose `underS` is above the lesson length; `null` = any length. */
  countByDuration: Array<{ underS: number | null; count: number }>;
  /** Added to the base number for the lesson's level. */
  levelDelta: Record<CefrLevel, number>;
  minQuestions: number;
  maxQuestions: number;
  /** A shorter lesson gets no quiz. */
  minDurationS: number;
  /** Times a learner may ask for a new quiz of their own lesson. */
  maxRecreate: number;
  /** Longest transcript sample the worker gives to the model. */
  maxWords: number;
  /** Answers without the transcript used to drop guessable questions; 0 = check off. */
  guessRuns: number;
  /** How often the api queues quizzes for lessons that have none. */
  sweepIntervalMin: number;
}

export interface EditorConfig {
  /** A sentence longer than this many seconds is flagged `too_long`. */
  longSentenceS: number;
  /** A sentence with more words than this is flagged `too_long`. */
  longSentenceWords: number;
  /** Silence inside or at the edges of a sentence longer than this is flagged `silence`. */
  silenceS: number;
  /** A gap between two sentences longer than this is flagged `gap`. */
  gapS: number;
  /** Step of the ± buttons and the `[` `]` `{` `}` keys. */
  nudgeS: number;
  /** Shortest time given to an added word. */
  minWordS: number;
  /** 0–1; a saved word with a lower score is low-confidence (`null` never is). */
  lowConfidenceScore: number;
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
  const int = (name: string, def: number, min = 1, max = Number.MAX_SAFE_INTEGER): number => {
    const v = str(name);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      invalid.push(max === Number.MAX_SAFE_INTEGER ? `${name} (integer >= ${min})` : `${name} (integer ${min}-${max})`);
      return def;
    }
    return n;
  };
  /** A finite decimal number; `minExclusive` true = must be greater than `min`. */
  const num = (name: string, def: number, min: number, minExclusive: boolean, max = Number.POSITIVE_INFINITY): number => {
    const v = str(name);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isFinite(n) || (minExclusive ? n <= min : n < min) || n > max) {
      const low = minExclusive ? `> ${min}` : `>= ${min}`;
      invalid.push(Number.isFinite(max) ? `${name} (number ${low} and <= ${max})` : `${name} (number ${low})`);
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

  /** A comma-separated setting read by `parse`, which returns `null` for a bad value. */
  const parsed = <T>(name: string, def: string, parse: (raw: string) => T | null, rule: string): T => {
    const fallback = parse(def) as T;
    const v = str(name);
    if (v === undefined) return fallback;
    const result = parse(v);
    if (result === null) {
      invalid.push(`${name} (${rule})`);
      return fallback;
    }
    return result;
  };

  /** A daily limit: unset = the default, set and empty = no limit configured (spec 013 FR-002). */
  const limit = (name: string, def: number): number | null =>
    env[name] !== undefined && env[name]?.trim() === '' ? null : int(name, def, 0);

  const databaseUrl = required('DATABASE_URL');
  const jwtAccessSecret = required('JWT_ACCESS_SECRET');
  if (jwtAccessSecret && jwtAccessSecret.length < 32) invalid.push('JWT_ACCESS_SECRET (at least 32 characters)');

  const webPublicUrl = (str('WEB_PUBLIC_URL') ?? 'http://localhost:5173').replace(/\/+$/, '');
  if (!/^https?:\/\/\S+$/.test(webPublicUrl)) invalid.push('WEB_PUBLIC_URL (http or https URL)');

  const trustProxy = parseTrustProxy(str('TRUST_PROXY'));
  if (trustProxy === null) invalid.push('TRUST_PROXY (loopback|linklocal|uniquelocal, IPs/CIDRs, or a hop count >= 1)');

  const quotaTimeZone = str('QUOTA_TIME_ZONE') ?? 'Asia/Ho_Chi_Minh';
  if (!isTimeZone(quotaTimeZone)) invalid.push('QUOTA_TIME_ZONE (IANA time zone name)');

  const adminEmail = str('ADMIN_EMAIL')?.toLowerCase() ?? null;
  if (adminEmail && (adminEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail))) {
    invalid.push('ADMIN_EMAIL (email address)');
  }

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
    ingestRateLimit: { max: int('INGEST_RATE_LIMIT_MAX', 60), windowS: int('INGEST_RATE_LIMIT_WINDOW_S', 60) },
    webPublicUrl,
    signup: {
      enabled: bool('SIGNUP_ENABLED', false),
      rateLimit: { max: int('SIGNUP_RATE_LIMIT_MAX', 5), windowS: int('SIGNUP_RATE_LIMIT_WINDOW_S', 900) },
      dataNoteVersion: str('SIGNUP_DATA_NOTE_VERSION') ?? '2026-12-3',
    },
    sharedWorker: { enabled: bool('SHARED_WORKER_ENABLED', false) },
    admin: { idleTimeoutMin: int('ADMIN_IDLE_TIMEOUT_MIN', 30), maxSessionH: int('ADMIN_MAX_SESSION_H', 8) },
    google: { clientId: str('GOOGLE_CLIENT_ID') ?? null },
    adminEmail,
    trustProxy: trustProxy ?? false,
    library: { enabled: bool('LIBRARY_ENABLED', false) },
    quota: { dailyDefault: int('LESSON_DAILY_QUOTA_DEFAULT', 1, 0), timeZone: quotaTimeZone },
    // set but empty = no cap (development); not set = 50 (fast 20261225-121500)
    worker: { dailyJobCap: env.WORKER_DAILY_JOB_CAP?.trim() === '' ? null : int('WORKER_DAILY_JOB_CAP', 50) },
    playlist: {
      dailyBudget: int('PLAYLIST_DAILY_BUDGET', 10, 0),
      maxItems: int('PLAYLIST_MAX_ITEMS', 200, 1, 500),
    },
    youtubeCooldown: {
      hours: int('YOUTUBE_COOLDOWN_HOURS', 24, 1, 168),
      maxDays: int('YOUTUBE_COOLDOWN_MAX_DAYS', 7, 1, 30),
    },
    dashboard: { workerOfflineWarnMin: int('WORKER_OFFLINE_WARN_MIN', 30, 5, 1440) },
    uploads: { maxConcurrent: int('LEARNER_UPLOAD_MAX_CONCURRENT', 4) },
    limits: {
      youtubeMaxDurationMin: int('YOUTUBE_MAX_DURATION_MIN', 30),
      learnerAudioMaxMb: int('LEARNER_AUDIO_MAX_MB', 50),
      learnerAudioMaxDurationMin: int('LEARNER_AUDIO_MAX_DURATION_MIN', 30),
      libraryMaxDurationMin: int('LIBRARY_MAX_DURATION_MIN', 90),
    },
    levelEstimate: {
      enabled: bool('LEVEL_ESTIMATE_ENABLED', true),
      runs: int('LEVEL_ESTIMATE_RUNS', 1, 1, 5),
      maxWords: int('LEVEL_ESTIMATE_MAX_WORDS', 6000, 500),
    },
    aiUsage: {
      limits: {
        all_calls: limit('AI_CALLS_PER_DAY', 20),
        writing_review: limit('WRITING_REVIEWS_PER_DAY', 4),
        report_comments: limit('AI_REPORT_COMMENTS_PER_DAY', 3),
      },
      appCallsPerDay: limit('AI_APP_CALLS_PER_DAY', 300),
      prices: parsed('AI_MODEL_PRICES', '', parsePrices, 'model=in/out pairs in US$ per million tokens, comma separated'),
      budgetUsd: str('AI_MONTHLY_BUDGET_USD') === undefined ? null : num('AI_MONTHLY_BUDGET_USD', 0, 0, true),
      warnPercent: int('AI_BUDGET_WARN_PERCENT', 80, 1, 100),
      forecastFromDay: int('AI_FORECAST_FROM_DAY', 7, 2, 28),
      maxCostWindowDays: int('AI_MAX_COST_WINDOW_DAYS', 30, 1, 365),
    },
    shadowing: { maxMinutes: int('SHADOWING_MAX_MINUTES', 30) },
    quiz: {
      enabled: bool('QUIZ_ENABLED', false),
      maxListens: int('QUIZ_MAX_LISTENS', 2, 1, 10),
      maxShortPlays: int('QUIZ_MAX_SHORT_PLAYS', 3, 0, 20),
      shortPartMinS: int('QUIZ_SHORT_PART_MIN_S', 20),
      shortPartMaxS: int('QUIZ_SHORT_PART_MAX_S', 40),
      laterSpeeds: parsed('QUIZ_LATER_SPEEDS', '0.75,1', parseSpeeds, 'different numbers 0.25-2, comma separated'),
      countByDuration: parsed(
        'QUIZ_COUNT_BY_DURATION',
        '180:4,420:6,900:8,*:10',
        parseCountByDuration,
        `seconds:count pairs with rising seconds, last one *:count, count 1-${QUIZ_QUESTIONS_CEILING}`,
      ),
      levelDelta: parsed(
        'QUIZ_LEVEL_DELTA',
        'A1:-1,A2:-1,B1:0,B2:0,C1:1,C2:1',
        parseLevelDelta,
        'level:change for each of A1-C2 once, whole numbers -10 to 10',
      ),
      minQuestions: int('QUIZ_MIN_QUESTIONS', 3, 1, QUIZ_QUESTIONS_CEILING),
      maxQuestions: int('QUIZ_MAX_QUESTIONS', 10, 1, QUIZ_QUESTIONS_CEILING),
      minDurationS: int('QUIZ_MIN_DURATION_S', 45, 0),
      maxRecreate: int('QUIZ_MAX_RECREATE', 2, 0),
      maxWords: int('QUIZ_MAX_WORDS', 6000, 500),
      guessRuns: int('QUIZ_GUESS_RUNS', 2, 0, 5),
      sweepIntervalMin: int('QUIZ_SWEEP_INTERVAL_MIN', 10),
    },
    audioSweep: {
      intervalMin: int('AUDIO_SWEEP_INTERVAL_MIN', 60, 0),
      // files younger than this are never deleted: uploads and imports in flight finish long before
      graceH: int('AUDIO_SWEEP_GRACE_H', 24, 1),
      maxDeletes: int('AUDIO_SWEEP_MAX_DELETES', 100, 1, 1000),
      dryRun: bool('AUDIO_SWEEP_DRY_RUN', false),
    },
    editor: {
      longSentenceS: num('EDITOR_LONG_SENTENCE_S', 15, 0, true),
      longSentenceWords: int('EDITOR_LONG_SENTENCE_WORDS', 25),
      silenceS: num('EDITOR_SILENCE_S', 2, 0, true),
      gapS: num('EDITOR_GAP_S', 3, 0, true),
      nudgeS: num('EDITOR_NUDGE_S', 0.1, 0, true),
      minWordS: num('EDITOR_MIN_WORD_S', 0.05, 0, true),
      lowConfidenceScore: num('EDITOR_LOW_CONFIDENCE_SCORE', 0.3, 0, false, 1),
    },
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

  const { streak } = config.defaults;
  streak.minActiveMinutes = int('STREAK_MIN_ACTIVE_MINUTES', streak.minActiveMinutes);
  streak.fireRisePercent = int('FIRE_RISE_PERCENT', streak.fireRisePercent, 1, 100);
  streak.fireFadeDays = int('FIRE_FADE_DAYS', streak.fireFadeDays);
  streak.fireFadePower = num('FIRE_FADE_POWER', streak.fireFadePower, 1, false);
  streak.goalMinutes = parsed('DAILY_GOAL_MINUTES', streak.goalMinutes.join(','), parseMinutes, 'minutes, like 15,30,45');
  streak.defaultGoalMinutes = int('DAILY_GOAL_DEFAULT_MINUTES', streak.defaultGoalMinutes);
  if (!streak.goalMinutes.includes(streak.defaultGoalMinutes)) {
    invalid.push('DAILY_GOAL_DEFAULT_MINUTES (one of DAILY_GOAL_MINUTES)');
  }

  if (config.worker.dailyJobCap !== null && config.playlist.dailyBudget > config.worker.dailyJobCap) {
    invalid.push('PLAYLIST_DAILY_BUDGET (at most WORKER_DAILY_JOB_CAP)');
  }
  if (config.quiz.minQuestions > config.quiz.maxQuestions) {
    invalid.push('QUIZ_MIN_QUESTIONS (at most QUIZ_MAX_QUESTIONS)');
  }
  if (config.quiz.shortPartMinS > config.quiz.shortPartMaxS) {
    invalid.push('QUIZ_SHORT_PART_MIN_S (at most QUIZ_SHORT_PART_MAX_S)');
  }

  if (missing.length || invalid.length) throw new ConfigError(missing, invalid);
  return config;
}

/** `a=1.25/10,b=0.5/2` → prices per model; `null` when an entry is not `model=in/out` with numbers ≥ 0. */
function parsePrices(raw: string): AiUsageConfig['prices'] | null {
  const prices: AiUsageConfig['prices'] = {};
  for (const entry of raw.split(',').map((e) => e.trim()).filter(Boolean)) {
    const match = /^([^=]+)=([0-9]+(?:\.[0-9]+)?)\/([0-9]+(?:\.[0-9]+)?)$/.exec(entry);
    if (!match) return null;
    prices[match[1]!.trim()] = { in: Number(match[2]), out: Number(match[3]) };
  }
  return prices;
}

/** `30,15` → `[15, 30]`; `null` when a value is not a whole number from 1 to 1440 or appears twice. */
function parseMinutes(raw: string): number[] | null {
  const minutes = raw.split(',').map((p) => Number(p.trim()));
  if (minutes.some((n) => !Number.isInteger(n) || n < 1 || n > 1440) || new Set(minutes).size !== minutes.length) return null;
  return minutes.sort((a, b) => a - b);
}

/** `0.75,1` → ascending speeds; `null` when a value is not 0.25–2 or appears twice. */
function parseSpeeds(raw: string): number[] | null {
  const speeds = raw.split(',').map((p) => Number(p.trim()));
  if (speeds.some((n) => !(n >= 0.25 && n <= 2)) || new Set(speeds).size !== speeds.length) return null;
  return speeds.sort((a, b) => a - b);
}

/** `180:4,*:10` → rows with rising `underS`, the last one `*` (any length); `null` when not so. */
function parseCountByDuration(raw: string): QuizConfig['countByDuration'] | null {
  const entries = raw.split(',').map((p) => p.split(':').map((x) => x.trim()));
  const rows: QuizConfig['countByDuration'] = [];
  let previous = 0;
  for (const [i, entry] of entries.entries()) {
    const [under = '', count = ''] = entry;
    if (entry.length !== 2 || !/^\d+$/.test(count)) return null;
    const n = Number(count);
    if (n < 1 || n > QUIZ_QUESTIONS_CEILING) return null;
    if (i === entries.length - 1) {
      if (under !== '*') return null;
      rows.push({ underS: null, count: n });
    } else {
      if (!/^\d+$/.test(under) || Number(under) <= previous) return null;
      previous = Number(under);
      rows.push({ underS: previous, count: n });
    }
  }
  return rows;
}

/** `A1:-1,…,C2:1` → one change per CEFR level; `null` when a level is missing, repeated or unknown. */
function parseLevelDelta(raw: string): Record<CefrLevel, number> | null {
  const found = new Map<string, number>();
  for (const part of raw.split(',')) {
    const [level = '', delta = '', ...rest] = part.split(':').map((x) => x.trim());
    if (rest.length || found.has(level) || !(CEFR_LEVELS as readonly string[]).includes(level)) return null;
    if (!/^-?\d+$/.test(delta) || Math.abs(Number(delta)) > 10) return null;
    found.set(level, Number(delta));
  }
  if (found.size !== CEFR_LEVELS.length) return null;
  return Object.fromEntries(CEFR_LEVELS.map((l) => [l, found.get(l)])) as Record<CefrLevel, number>;
}

/** True for a time zone name the runtime knows (IANA, e.g. `Asia/Ho_Chi_Minh`). */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const IPV4_CIDR = /^(\d{1,3})(\.\d{1,3}){3}(\/\d{1,2})?$/;
const IPV6_CIDR = /^[0-9a-f:]+(\/\d{1,3})?$/i;

/**
 * Parses TRUST_PROXY. Returns `false` when unset/"false", `null` when invalid. "true" is refused
 * on purpose: trusting every hop lets any client fake its IP with X-Forwarded-For.
 */
export function parseTrustProxy(raw: string | undefined): false | number | string | null {
  if (raw === undefined || raw.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops >= 1 ? hops : null;
  }
  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const ok = parts.every((p) => NAMED_RANGES.has(p) || IPV4_CIDR.test(p) || (p.includes(':') && IPV6_CIDR.test(p)));
  return ok ? parts.join(',') : null;
}
