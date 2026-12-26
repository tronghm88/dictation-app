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
    expect(c.defaults.jobs).toEqual({ stuckAfterH: 2, maxAttempts: 3, reaperIntervalMin: 10 });
    expect(c.ingestRateLimit).toEqual({ max: 60, windowS: 60 });
    expect(c.defaults).toEqual(SERVER_DEFAULTS);
    // spec 004 research R15: the worker's own daily limit is not an api setting any more
    expect(c.defaults).not.toHaveProperty('worker');
  });

  it('has the audio server defaults (spec 002 data-model §4, 004 research R10)', () => {
    expect(loadConfig(base).defaults.audio).toEqual({ maxBytes: 52_428_800, urlTtlS: 1800, uploadUrlTtlS: 900 });
    expect(loadConfig(base).defaults.audio).not.toHaveProperty('maxDurationS');
  });

  it('limits a shadowing recording to 30 minutes unless SHADOWING_MAX_MINUTES says otherwise (spec 008)', () => {
    expect(loadConfig(base).shadowing).toEqual({ maxMinutes: 30 });
    expect(loadConfig({ ...base, SHADOWING_MAX_MINUTES: '5' }).shadowing).toEqual({ maxMinutes: 5 });
    expect(() => loadConfig({ ...base, SHADOWING_MAX_MINUTES: '0' })).toThrow('SHADOWING_MAX_MINUTES');
  });

  it('has the study-day and fire values of spec 010, each changeable without a code change (FR-024)', () => {
    expect(loadConfig(base).defaults.streak).toMatchObject({
      minActiveMinutes: 10,
      fireRisePercent: 10,
      fireFadeDays: 7,
      fireFadePower: 2,
    });
    const env = { STREAK_MIN_ACTIVE_MINUTES: '15', FIRE_RISE_PERCENT: '20', FIRE_FADE_DAYS: '14', FIRE_FADE_POWER: '1.5' };
    expect(loadConfig({ ...base, ...env }).defaults.streak).toMatchObject({
      minActiveMinutes: 15,
      fireRisePercent: 20,
      fireFadeDays: 14,
      fireFadePower: 1.5,
    });
    for (const [name, value] of [
      ['STREAK_MIN_ACTIVE_MINUTES', '0'],
      ['FIRE_RISE_PERCENT', '101'],
      ['FIRE_FADE_DAYS', '0'],
      ['FIRE_FADE_POWER', '0.5'],
    ] as const) {
      expect(() => loadConfig({ ...base, [name]: value })).toThrow(name);
    }
  });

  it('offers daily goals of 15, 30 and 45 minutes, 30 by default (spec 010 FR-025)', () => {
    expect(loadConfig(base).defaults.streak).toMatchObject({ goalMinutes: [15, 30, 45], defaultGoalMinutes: 30 });
    const c = loadConfig({ ...base, DAILY_GOAL_MINUTES: '60,20', DAILY_GOAL_DEFAULT_MINUTES: '20' });
    expect(c.defaults.streak).toMatchObject({ goalMinutes: [20, 60], defaultGoalMinutes: 20 });
    expect(() => loadConfig({ ...base, DAILY_GOAL_MINUTES: '15,x' })).toThrow('DAILY_GOAL_MINUTES');
    expect(() => loadConfig({ ...base, DAILY_GOAL_DEFAULT_MINUTES: '20' })).toThrow('DAILY_GOAL_DEFAULT_MINUTES');
  });

  describe('audio orphan sweep (security review follow-up)', () => {
    it('runs every 60 min with a 24 h grace, 100 deletes per run, not a dry run', () => {
      expect(loadConfig(base).audioSweep).toEqual({ intervalMin: 60, graceH: 24, maxDeletes: 100, dryRun: false });
    });

    it('reads the variables; 0 turns the sweep off', () => {
      const c = loadConfig({
        ...base,
        AUDIO_SWEEP_INTERVAL_MIN: '0',
        AUDIO_SWEEP_GRACE_H: '48',
        AUDIO_SWEEP_MAX_DELETES: '10',
        AUDIO_SWEEP_DRY_RUN: 'true',
      });
      expect(c.audioSweep).toEqual({ intervalMin: 0, graceH: 48, maxDeletes: 10, dryRun: true });
    });

    it('refuses a grace below 1 h, a limit outside 1-1000 and a bad switch, naming only the variables', () => {
      for (const [name, value] of [
        ['AUDIO_SWEEP_GRACE_H', '0'],
        ['AUDIO_SWEEP_MAX_DELETES', '0'],
        ['AUDIO_SWEEP_MAX_DELETES', '1001'],
        ['AUDIO_SWEEP_INTERVAL_MIN', '-1'],
        ['AUDIO_SWEEP_DRY_RUN', 'maybe'],
      ] as const) {
        let error: unknown;
        try {
          loadConfig({ ...base, [name]: value });
        } catch (err) {
          error = err;
        }
        expect(error).toBeInstanceOf(ConfigError);
        expect((error as ConfigError).invalid.join(' ')).toContain(name);
        expect((error as ConfigError).message).not.toContain(`=${value}`);
      }
    });
  });

  describe('master library and limits (spec 004 research R15, T004)', () => {
    it('applies every default, with the library switched off', () => {
      const c = loadConfig(base);
      expect(c.library).toEqual({ enabled: false });
      expect(c.quota).toEqual({ dailyDefault: 1, timeZone: 'Asia/Ho_Chi_Minh' });
      expect(c.worker).toEqual({ dailyJobCap: 50 });
      expect(c.uploads).toEqual({ maxConcurrent: 4 });
      expect(c.limits).toEqual({
        youtubeMaxDurationMin: 30,
        learnerAudioMaxMb: 50,
        learnerAudioMaxDurationMin: 30,
        libraryMaxDurationMin: 90,
      });
      expect(c.levelEstimate).toEqual({ enabled: true, runs: 1, maxWords: 6000 });
    });

    it('reads every variable from the environment', () => {
      const c = loadConfig({
        ...base,
        LIBRARY_ENABLED: 'true',
        LESSON_DAILY_QUOTA_DEFAULT: '3',
        WORKER_DAILY_JOB_CAP: '20',
        YOUTUBE_MAX_DURATION_MIN: '45',
        LEARNER_AUDIO_MAX_MB: '40',
        LEARNER_AUDIO_MAX_DURATION_MIN: '20',
        LIBRARY_MAX_DURATION_MIN: '120',
        QUOTA_TIME_ZONE: 'Europe/Berlin',
        LEVEL_ESTIMATE_ENABLED: 'false',
        LEVEL_ESTIMATE_RUNS: '5',
        LEVEL_ESTIMATE_MAX_WORDS: '500',
        LEARNER_UPLOAD_MAX_CONCURRENT: '2',
      });
      expect(c.library).toEqual({ enabled: true });
      expect(c.quota).toEqual({ dailyDefault: 3, timeZone: 'Europe/Berlin' });
      expect(c.worker).toEqual({ dailyJobCap: 20 });
      expect(c.uploads).toEqual({ maxConcurrent: 2 });
      expect(c.limits).toEqual({
        youtubeMaxDurationMin: 45,
        learnerAudioMaxMb: 40,
        learnerAudioMaxDurationMin: 20,
        libraryMaxDurationMin: 120,
      });
      expect(c.levelEstimate).toEqual({ enabled: false, runs: 5, maxWords: 500 });
      expect(loadConfig({ ...base, LIBRARY_ENABLED: 'false' }).library.enabled).toBe(false);
    });

    it('fast 20261225-121500: an empty WORKER_DAILY_JOB_CAP means no cap; not set keeps 50', () => {
      expect(loadConfig({ ...base, WORKER_DAILY_JOB_CAP: '' }).worker).toEqual({ dailyJobCap: null });
      expect(loadConfig({ ...base, WORKER_DAILY_JOB_CAP: '  ' }).worker).toEqual({ dailyJobCap: null });
      expect(loadConfig(base).worker).toEqual({ dailyJobCap: 50 });
      // the playlist budget check only applies when there is a cap
      expect(loadConfig({ ...base, WORKER_DAILY_JOB_CAP: '', PLAYLIST_DAILY_BUDGET: '60' }).playlist.dailyBudget).toBe(60);
    });

    it('allows a default quota of 0 (no learner may add lessons)', () => {
      expect(loadConfig({ ...base, LESSON_DAILY_QUOTA_DEFAULT: '0' }).quota.dailyDefault).toBe(0);
    });

    it.each([
      ['WORKER_DAILY_JOB_CAP', '0'],
      ['WORKER_DAILY_JOB_CAP', '-1'],
      ['LEVEL_ESTIMATE_RUNS', '6'],
      ['LEVEL_ESTIMATE_RUNS', '0'],
      ['LEVEL_ESTIMATE_MAX_WORDS', '499'],
      ['LESSON_DAILY_QUOTA_DEFAULT', '-1'],
      ['YOUTUBE_MAX_DURATION_MIN', '0'],
      ['LEARNER_AUDIO_MAX_MB', '1.5'],
      ['LIBRARY_ENABLED', 'yes'],
      ['QUOTA_TIME_ZONE', 'Mars/Base'],
      ['LEARNER_UPLOAD_MAX_CONCURRENT', '0'],
    ])('stops start-up for %s=%s, naming the variable and not the value', (name, value) => {
      let error: unknown;
      try {
        loadConfig({ ...base, [name]: value });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as Error).message;
      expect(message).toContain(name);
      expect(message).not.toContain(`=${value}`);
      if (value.length > 2) expect(message).not.toContain(value);
    });
  });

  describe('playlist import, YouTube cool-down and Dashboard (spec 006 research R10)', () => {
    it('applies the defaults', () => {
      const c = loadConfig(base);
      expect(c.playlist).toEqual({ dailyBudget: 10, maxItems: 200 });
      expect(c.youtubeCooldown).toEqual({ hours: 24, maxDays: 7 });
      expect(c.dashboard).toEqual({ workerOfflineWarnMin: 30 });
    });

    it('reads every variable from the environment; a budget of 0 stops playlist videos', () => {
      const c = loadConfig({
        ...base,
        PLAYLIST_DAILY_BUDGET: '0',
        PLAYLIST_MAX_ITEMS: '500',
        YOUTUBE_COOLDOWN_HOURS: '168',
        YOUTUBE_COOLDOWN_MAX_DAYS: '30',
        WORKER_OFFLINE_WARN_MIN: '5',
      });
      expect(c.playlist).toEqual({ dailyBudget: 0, maxItems: 500 });
      expect(c.youtubeCooldown).toEqual({ hours: 168, maxDays: 30 });
      expect(c.dashboard).toEqual({ workerOfflineWarnMin: 5 });
    });

    it('refuses a playlist budget above the worker daily job cap', () => {
      expect(() => loadConfig({ ...base, WORKER_DAILY_JOB_CAP: '20', PLAYLIST_DAILY_BUDGET: '21' })).toThrow(
        /PLAYLIST_DAILY_BUDGET/,
      );
      expect(loadConfig({ ...base, WORKER_DAILY_JOB_CAP: '20', PLAYLIST_DAILY_BUDGET: '20' }).playlist.dailyBudget).toBe(20);
    });

    it.each([
      ['PLAYLIST_DAILY_BUDGET', '-1'],
      ['PLAYLIST_DAILY_BUDGET', '2.5'],
      ['PLAYLIST_MAX_ITEMS', '0'],
      ['PLAYLIST_MAX_ITEMS', '501'],
      ['YOUTUBE_COOLDOWN_HOURS', '0'],
      ['YOUTUBE_COOLDOWN_HOURS', '169'],
      ['YOUTUBE_COOLDOWN_MAX_DAYS', '0'],
      ['YOUTUBE_COOLDOWN_MAX_DAYS', '31'],
      ['WORKER_OFFLINE_WARN_MIN', '4'],
      ['WORKER_OFFLINE_WARN_MIN', '1441'],
    ])('stops start-up for %s=%s, naming the variable', (name, value) => {
      let error: unknown;
      try {
        loadConfig({ ...base, [name]: value });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).invalid.join(' ')).toContain(name);
    });
  });

  describe('lesson editor (spec 005 data-model §9, research R12)', () => {
    it('applies the defaults', () => {
      expect(loadConfig(base).editor).toEqual({
        longSentenceS: 15,
        longSentenceWords: 25,
        silenceS: 2,
        gapS: 3,
        nudgeS: 0.1,
        minWordS: 0.05,
        lowConfidenceScore: 0.3,
      });
    });

    it('reads every variable from the environment, decimals allowed for seconds and the score', () => {
      const c = loadConfig({
        ...base,
        EDITOR_LONG_SENTENCE_S: '12.5',
        EDITOR_LONG_SENTENCE_WORDS: '30',
        EDITOR_SILENCE_S: '1.5',
        EDITOR_GAP_S: '4',
        EDITOR_NUDGE_S: '0.05',
        EDITOR_MIN_WORD_S: '0.02',
        EDITOR_LOW_CONFIDENCE_SCORE: '0.5',
      });
      expect(c.editor).toEqual({
        longSentenceS: 12.5,
        longSentenceWords: 30,
        silenceS: 1.5,
        gapS: 4,
        nudgeS: 0.05,
        minWordS: 0.02,
        lowConfidenceScore: 0.5,
      });
      expect(loadConfig({ ...base, EDITOR_LOW_CONFIDENCE_SCORE: '0' }).editor.lowConfidenceScore).toBe(0);
    });

    it.each([
      ['EDITOR_LONG_SENTENCE_S', '0'],
      ['EDITOR_LONG_SENTENCE_S', 'abc'],
      ['EDITOR_LONG_SENTENCE_WORDS', '0'],
      ['EDITOR_LONG_SENTENCE_WORDS', '2.5'],
      ['EDITOR_SILENCE_S', '-1'],
      ['EDITOR_GAP_S', '0'],
      ['EDITOR_NUDGE_S', 'fast'],
      ['EDITOR_NUDGE_S', '0'],
      ['EDITOR_MIN_WORD_S', '-0.05'],
      ['EDITOR_LOW_CONFIDENCE_SCORE', '1.5'],
      ['EDITOR_LOW_CONFIDENCE_SCORE', '-0.1'],
      ['EDITOR_LOW_CONFIDENCE_SCORE', 'Infinity'],
    ])('stops start-up for %s=%s, naming the variable and not the value', (name, value) => {
      let error: unknown;
      try {
        loadConfig({ ...base, [name]: value });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).invalid.join(' ')).toContain(name);
      expect((error as Error).message).not.toContain(`=${value}`);
    });
  });

  describe('listening quiz (spec 007 research R12)', () => {
    const problem = (env: Record<string, string>): ConfigError => {
      try {
        loadConfig({ ...base, ...env });
      } catch (e) {
        if (e instanceof ConfigError) return e;
        throw e;
      }
      throw new Error('expected a ConfigError');
    };

    it('applies every default, with the quiz switched off', () => {
      expect(loadConfig(base).quiz).toEqual({
        enabled: false,
        maxListens: 2,
        maxShortPlays: 3,
        shortPartMinS: 20,
        shortPartMaxS: 40,
        laterSpeeds: [0.75, 1],
        countByDuration: [
          { underS: 180, count: 4 },
          { underS: 420, count: 6 },
          { underS: 900, count: 8 },
          { underS: null, count: 10 },
        ],
        levelDelta: { A1: -1, A2: -1, B1: 0, B2: 0, C1: 1, C2: 1 },
        minQuestions: 3,
        maxQuestions: 10,
        minDurationS: 45,
        maxRecreate: 2,
        maxWords: 6000,
        guessRuns: 2,
        sweepIntervalMin: 10,
      });
    });

    it('reads every variable from the environment; 0 turns the guess check off', () => {
      const c = loadConfig({
        ...base,
        QUIZ_ENABLED: 'true',
        QUIZ_MAX_LISTENS: '3',
        QUIZ_MAX_SHORT_PLAYS: '0',
        QUIZ_SHORT_PART_MIN_S: '10',
        QUIZ_SHORT_PART_MAX_S: '30',
        QUIZ_LATER_SPEEDS: ' 1, 0.5 ,0.75',
        QUIZ_COUNT_BY_DURATION: '120:3, 600:5, *:7',
        QUIZ_LEVEL_DELTA: 'C2:2, C1:1, B2:0, B1:0, A2:-2, A1:-2',
        QUIZ_MIN_QUESTIONS: '2',
        QUIZ_MAX_QUESTIONS: '8',
        QUIZ_MIN_DURATION_S: '0',
        QUIZ_MAX_RECREATE: '0',
        QUIZ_MAX_WORDS: '500',
        QUIZ_GUESS_RUNS: '0',
        QUIZ_SWEEP_INTERVAL_MIN: '1',
      });
      expect(c.quiz).toEqual({
        enabled: true,
        maxListens: 3,
        maxShortPlays: 0,
        shortPartMinS: 10,
        shortPartMaxS: 30,
        laterSpeeds: [0.5, 0.75, 1],
        countByDuration: [
          { underS: 120, count: 3 },
          { underS: 600, count: 5 },
          { underS: null, count: 7 },
        ],
        levelDelta: { A1: -2, A2: -2, B1: 0, B2: 0, C1: 1, C2: 2 },
        minQuestions: 2,
        maxQuestions: 8,
        minDurationS: 0,
        maxRecreate: 0,
        maxWords: 500,
        guessRuns: 0,
        sweepIntervalMin: 1,
      });
    });

    it('accepts a single "*" entry as the whole table', () => {
      expect(loadConfig({ ...base, QUIZ_COUNT_BY_DURATION: '*:6' }).quiz.countByDuration).toEqual([
        { underS: null, count: 6 },
      ]);
    });

    it.each([
      ['QUIZ_ENABLED', 'yes'],
      ['QUIZ_MAX_LISTENS', '0'],
      ['QUIZ_MAX_SHORT_PLAYS', '-1'],
      ['QUIZ_SHORT_PART_MIN_S', '0'],
      ['QUIZ_SHORT_PART_MAX_S', '2.5'],
      ['QUIZ_MIN_QUESTIONS', '0'],
      ['QUIZ_MAX_QUESTIONS', '21'],
      ['QUIZ_MIN_DURATION_S', '-1'],
      ['QUIZ_MAX_RECREATE', '-1'],
      ['QUIZ_MAX_WORDS', '499'],
      ['QUIZ_GUESS_RUNS', '6'],
      ['QUIZ_SWEEP_INTERVAL_MIN', '0'],
      // speeds: numbers from 0.25 to 2, no value twice
      ['QUIZ_LATER_SPEEDS', 'fast'],
      ['QUIZ_LATER_SPEEDS', '0.75,,1'],
      ['QUIZ_LATER_SPEEDS', '0.1,1'],
      ['QUIZ_LATER_SPEEDS', '1,3'],
      ['QUIZ_LATER_SPEEDS', '1,1'],
      // table: "seconds:count" with rising seconds, one "*" entry at the end
      ['QUIZ_COUNT_BY_DURATION', '180:4,420:6'],
      ['QUIZ_COUNT_BY_DURATION', '*:10,180:4'],
      ['QUIZ_COUNT_BY_DURATION', '420:6,180:4,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '180:4,180:6,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '180:0,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '0:4,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '180:4:1,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '180,*:10'],
      ['QUIZ_COUNT_BY_DURATION', '180:4,*:2.5'],
      // level change: each of the six levels once, a whole number
      ['QUIZ_LEVEL_DELTA', 'A1:-1,A2:-1,B1:0,B2:0,C1:1'],
      ['QUIZ_LEVEL_DELTA', 'A1:-1,A1:-1,B1:0,B2:0,C1:1,C2:1'],
      ['QUIZ_LEVEL_DELTA', 'A1:-1,A2:-1,B1:0,B2:0,C1:1,D1:1'],
      ['QUIZ_LEVEL_DELTA', 'A1:-1,A2:-1,B1:,B2:0,C1:1,C2:1'],
      ['QUIZ_LEVEL_DELTA', 'A1:-1,A2:-1,B1:0.5,B2:0,C1:1,C2:1'],
      ['QUIZ_LEVEL_DELTA', 'A1:-11,A2:-1,B1:0,B2:0,C1:1,C2:1'],
    ])('stops start-up for %s=%s, naming the variable and not the value', (name, value) => {
      const error = problem({ [name]: value });
      expect(error.invalid.join(' ')).toContain(name);
      expect(error.message).not.toContain(`=${value}`);
      if (value.length > 3) expect(error.message).not.toContain(value);
    });

    it('refuses a minimum above its maximum, naming both variables', () => {
      expect(problem({ QUIZ_MIN_QUESTIONS: '6', QUIZ_MAX_QUESTIONS: '5' }).invalid.join(' ')).toMatch(
        /QUIZ_MIN_QUESTIONS.*QUIZ_MAX_QUESTIONS/,
      );
      expect(problem({ QUIZ_SHORT_PART_MIN_S: '41' }).invalid.join(' ')).toMatch(
        /QUIZ_SHORT_PART_MIN_S.*QUIZ_SHORT_PART_MAX_S/,
      );
    });
  });

  it('has the sign-up, shared-worker and admin settings, with both switches off (spec 003 R1)', () => {
    const c = loadConfig(base);
    expect(c.signup).toEqual({ enabled: false, rateLimit: { max: 5, windowS: 900 }, dataNoteVersion: '2026-12-3' });
    expect(c.sharedWorker).toEqual({ enabled: false });
    expect(c.admin).toEqual({ idleTimeoutMin: 30, maxSessionH: 8 });
    expect(c.defaults.videos).toEqual({ maxWaitingPerUser: 3 });
    expect(c.defaults.admin).toEqual({ pageSize: 50 });
  });

  it('reads the sign-up, shared-worker and admin settings from the environment', () => {
    const c = loadConfig({
      ...base,
      SIGNUP_ENABLED: 'true',
      SIGNUP_RATE_LIMIT_MAX: '3',
      SIGNUP_RATE_LIMIT_WINDOW_S: '60',
      SIGNUP_DATA_NOTE_VERSION: '2027-01-1',
      SHARED_WORKER_ENABLED: 'true',
      ADMIN_IDLE_TIMEOUT_MIN: '10',
      ADMIN_MAX_SESSION_H: '2',
    });
    expect(c.signup).toEqual({ enabled: true, rateLimit: { max: 3, windowS: 60 }, dataNoteVersion: '2027-01-1' });
    expect(c.sharedWorker).toEqual({ enabled: true });
    expect(c.admin).toEqual({ idleTimeoutMin: 10, maxSessionH: 2 });
    expect(() => loadConfig({ ...base, SIGNUP_ENABLED: 'yes' })).toThrow(/SIGNUP_ENABLED/);
    expect(() => loadConfig({ ...base, ADMIN_IDLE_TIMEOUT_MIN: '0' })).toThrow(/ADMIN_IDLE_TIMEOUT_MIN/);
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

  it('reads the ingest rate limit per device from the environment', () => {
    const c = loadConfig({ ...base, INGEST_RATE_LIMIT_MAX: '10', INGEST_RATE_LIMIT_WINDOW_S: '30' });
    expect(c.ingestRateLimit).toEqual({ max: 10, windowS: 30 });
    expect(() => loadConfig({ ...base, INGEST_RATE_LIMIT_MAX: '0' })).toThrow(/INGEST_RATE_LIMIT_MAX/);
  });

  it('rejects invalid numbers and booleans by name', () => {
    expect(() => loadConfig({ ...base, PORT: 'abc', COOKIE_SECURE: 'maybe' })).toThrow(/PORT.*COOKIE_SECURE/);
  });

  describe('AI cost control (spec 013)', () => {
    it('limits calls and uses per user and for the whole app, with no prices or budget by default', () => {
      expect(loadConfig(base).aiUsage).toEqual({
        limits: { all_calls: 20, writing_review: 4, report_comments: 3 },
        appCallsPerDay: 300,
        prices: {},
        budgetUsd: null,
        warnPercent: 80,
        forecastFromDay: 7,
        maxCostWindowDays: 30,
      });
    });

    it('reads every value from the environment; 0 is a limit, an empty value is no limit', () => {
      const env = {
        AI_CALLS_PER_DAY: '0',
        WRITING_REVIEWS_PER_DAY: '10',
        AI_REPORT_COMMENTS_PER_DAY: '',
        AI_APP_CALLS_PER_DAY: ' ',
        AI_MONTHLY_BUDGET_USD: '20.5',
        AI_BUDGET_WARN_PERCENT: '50',
        AI_FORECAST_FROM_DAY: '3',
        AI_MAX_COST_WINDOW_DAYS: '14',
      };
      expect(loadConfig({ ...base, ...env }).aiUsage).toMatchObject({
        limits: { all_calls: 0, writing_review: 10, report_comments: null },
        appCallsPerDay: null,
        budgetUsd: 20.5,
        warnPercent: 50,
        forecastFromDay: 3,
        maxCostWindowDays: 14,
      });
    });

    it('reads the price of each model in US dollars per million tokens', () => {
      const prices = loadConfig({ ...base, AI_MODEL_PRICES: 'model-a=1.25/10, ft:model-b=0.5/2' }).aiUsage.prices;
      expect(prices).toEqual({ 'model-a': { in: 1.25, out: 10 }, 'ft:model-b': { in: 0.5, out: 2 } });
    });

    it('refuses bad limits, prices and budget, naming the variable', () => {
      for (const [name, value] of [
        ['AI_CALLS_PER_DAY', '-1'],
        ['WRITING_REVIEWS_PER_DAY', '1.5'],
        ['AI_APP_CALLS_PER_DAY', 'many'],
        ['AI_MODEL_PRICES', 'model-a=1.25'],
        ['AI_MODEL_PRICES', 'model-a=-1/2'],
        ['AI_MONTHLY_BUDGET_USD', '0'],
        ['AI_BUDGET_WARN_PERCENT', '101'],
      ] as const) {
        expect(() => loadConfig({ ...base, [name]: value })).toThrow(name);
      }
    });
  });

  describe('TRUST_PROXY (reverse proxy in front of the api)', () => {
    it('is off by default (local development has no proxy)', () => {
      expect(loadConfig(base).trustProxy).toBe(false);
      expect(loadConfig({ ...base, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    });

    it('accepts named ranges, IPs, CIDRs and hop counts', () => {
      expect(loadConfig({ ...base, TRUST_PROXY: 'loopback' }).trustProxy).toBe('loopback');
      expect(loadConfig({ ...base, TRUST_PROXY: ' 127.0.0.1, 172.18.0.0/16 ' }).trustProxy).toBe(
        '127.0.0.1,172.18.0.0/16',
      );
      expect(loadConfig({ ...base, TRUST_PROXY: 'loopback,uniquelocal' }).trustProxy).toBe('loopback,uniquelocal');
      expect(loadConfig({ ...base, TRUST_PROXY: '1' }).trustProxy).toBe(1);
    });

    it('refuses "true" (trust every proxy lets clients fake their IP) and junk values', () => {
      expect(() => loadConfig({ ...base, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
      expect(() => loadConfig({ ...base, TRUST_PROXY: '*' })).toThrow(/TRUST_PROXY/);
      expect(() => loadConfig({ ...base, TRUST_PROXY: 'nginx.local' })).toThrow(/TRUST_PROXY/);
      expect(() => loadConfig({ ...base, TRUST_PROXY: '0' })).toThrow(/TRUST_PROXY/);
    });
  });
});
