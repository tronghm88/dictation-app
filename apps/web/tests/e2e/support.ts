// Shared e2e support: an in-memory backend (route interception) and a stub of the YouTube
// IFrame API, so the specs run without the api and without the internet.
import type { components } from '@dictation/contracts';
import type { BrowserContext, Page, Request, Route } from '@playwright/test';

export const VIDEO_ID = '11111111-1111-4111-8111-111111111111';
/** Stands in for the presigned link of the audio store (spec 002 T044); not a real store. */
export const AUDIO_URL = 'https://audio-store.test/lesson.wav';
export const SEG = (n: number) => `22222222-2222-4222-8222-00000000000${n}`;

export interface Segment {
  id: string;
  idx: number;
  start: number;
  end: number;
  text: string;
  editedText: string | null;
  translationVi: string | null;
  lowConfidenceWordIdx: number[];
  properNouns: string[];
  vocab: never[];
}

interface TimeRange {
  fromS: number;
  toS: number;
}

/** `AttemptProgress` of the contract. */
interface Attempt {
  id: string;
  segmentId: string;
  status: 'in_progress' | 'completed' | 'skipped' | 'revealed';
  replaysFull: number;
  replaysPartial: number;
  partialRanges: TimeRange[];
  submits: number;
  hintLevel: number;
  revealedWordIdx: number[];
  timeSpentMs: number;
}

/** A `hintsUsed` item as the api accepts it. */
export interface HintUse {
  level?: number;
  wordIdx?: number;
  at?: string;
}

/** Server-only fields of a stored attempt. */
interface StoredAttempt extends Attempt {
  score: number | null;
  hintsUsed: HintUse[];
  /** Creation order, standing in for `started_at`. */
  seq: number;
}

/** In-memory backend shared by every browser context of the test (like one real server). */
export class FakeBackend {
  segments: Segment[];
  attempts: StoredAttempt[] = [];
  currentSegmentIdx = 0;
  /** `lesson_progress.pass_started_at`: attempts with a lower `seq` belong to an older pass. */
  passStartSeq = 0;
  restarts = 0;
  patches: Record<string, unknown>[] = [];
  finishes: Record<string, unknown>[] = [];
  segmentPatches: Record<string, unknown>[] = [];
  /** Spec 010: `GET /home`, `GET /streak` and the events the home page sent. */
  home: components['schemas']['HomeNext'] = {
    main: null,
    more: null,
    waitingDictation: null,
    cardsDue: 0,
    newLearner: false,
    preparing: false,
  };
  study: components['schemas']['Streak'] = {
    today: '2026-12-15',
    dayCount: 42,
    fire: 77,
    todayQualified: false,
    missedDays: 0,
    todayActiveMinutes: 6,
    minActiveMinutes: 10,
    minLessons: 1,
    welcomeAfterMissedDays: 3,
    goalMinutes: 30,
    goalChoices: [15, 30, 45],
    week: ['14', '15', '16', '17', '18', '19', '20'].map((d) => ({ date: `2026-12-${d}`, qualified: d === '14' })),
    heatmap: [],
  };
  homeEvents: string[] = [];
  /** Set before `prepare` to give the lesson a listening quiz (spec 007); none by default. */
  quiz: FakeQuiz | null = null;
  /** `audio` makes the lesson an audio lesson played from `AUDIO_URL` (spec 002 US2). */
  source: 'youtube' | 'audio' = 'youtube';
  audioUrlRequests = 0;
  /**
   * Spec 008: set before `prepare` to give the lesson its tabs with the quiz off, so Shadowing can
   * be opened. Without it the quiz read answers 404 and the page is dictation alone, as before.
   */
  shadowing: { maxMinutes: number } | null = null;
  lastTab: string | null = null;
  activity: { activeSeconds: number; kind: string }[] = [];
  /** Every api call with its body, to check that no audio is sent (spec 008 FR-011). */
  requests: { method: string; path: string; body: string | null }[] = [];
  private seq = 0;

  constructor(
    segments: Segment[] = [
      seg(1, 1, 2.5, 'I am 20.', 'Tôi 20 tuổi.'),
      seg(2, 3, 5, 'She sells sea shells.', 'Cô ấy bán vỏ sò.'),
      seg(3, 6, 8.5, 'The weather is nice today.', 'Hôm nay trời đẹp.'),
    ],
  ) {
    this.segments = segments;
  }

  /** Attempts of the current pass (like the api: started at or after the last restart). */
  private pass(segmentId: string) {
    return this.attempts.filter((a) => a.segmentId === segmentId && a.seq >= this.passStartSeq);
  }

  private openAttempt(segmentId: string) {
    return this.pass(segmentId).find((a) => a.status === 'in_progress') ?? null;
  }

  private lessonCompleted() {
    return this.segments.every((s) => {
      const latest = this.pass(s.id).at(-1);
      return latest !== undefined && latest.status !== 'in_progress';
    });
  }

  lesson() {
    const current = this.segments[this.currentSegmentIdx];
    const open = current ? this.openAttempt(current.id) : null;
    return {
      video: {
        id: VIDEO_ID,
        source: this.source,
        youtubeId: this.source === 'audio' ? null : 'abcdefghijk',
        title: 'Small talk',
        status: 'ready',
        durationS: 60,
      },
      segments: this.segments,
      progress: { currentSegmentIdx: this.currentSegmentIdx, openAttempt: open ? progressOf(open) : null },
      segmentStatus: this.segments.map((s) => ({
        segmentId: s.id,
        status: this.pass(s.id).at(-1)?.status ?? 'none',
      })),
      segmentScore: this.segments.map(
        (s) =>
          this.pass(s.id)
            .filter((a) => a.status !== 'in_progress')
            .at(-1)?.score ?? null,
      ),
      config: { player: { padMs: 200, minRangeS: 0.5 } },
    };
  }

  /** The api of the Shadowing tab; `null` for every other call. */
  private handleShadowing(method: string, path: string, body: Record<string, unknown>) {
    if (!this.shadowing) return null;
    if (method === 'GET' && path === '/me/settings') {
      const settings = { locale: 'vi', name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: this.shadowing };
      return { status: 200, body: settings };
    }
    if (method === 'PUT' && path === `/videos/${VIDEO_ID}/tab` && !this.quiz) {
      this.lastTab = String(body.tab);
      return { status: 204 };
    }
    if (method === 'POST' && path === '/activity') {
      this.activity.push(body as { activeSeconds: number; kind: string });
      return { status: 204 };
    }
    if (method === 'GET' && path === `/videos/${VIDEO_ID}/quiz` && !this.quiz) {
      const { source, title, durationS, youtubeId } = this.lesson().video;
      return {
        status: 200,
        body: {
          lesson: { videoId: VIDEO_ID, title, source, youtubeId, durationS, level: null, levelIsEstimate: false },
          state: 'off',
          canRecreate: false,
          lastTab: this.lastTab,
          hasDictationProgress: false,
          limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
          questions: [],
          openTry: null,
          results: { first: null, latest: null },
        },
      };
    }
    return null;
  }

  async handle(route: Route, request: Request) {
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    this.requests.push({ method, path, body: request.postData() });
    const body = request.postData()
      ? (JSON.parse(request.postData() ?? '{}') as Record<string, unknown>)
      : {};
    const json = (status: number, data: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (method === 'POST' && path === '/auth/refresh') {
      // Shadowing keeps its recordings per account: it needs a token that names one (spec 008).
      const accessToken = this.shadowing ? `h.${btoa(JSON.stringify({ sub: 'learner-1' }))}.s` : 'test-token';
      return json(200, { accessToken, expiresIn: 900 });
    }
    if (method === 'GET' && path === '/home') return json(200, this.home);
    if (method === 'GET' && path === '/streak') return json(200, this.study);
    if (method === 'GET' && path === '/home/week') {
      const week = { sentencesDone: 5, accuracy: 0.9, cardsReviewed: 2 };
      return json(200, { thisWeek: week, lastWeek: { ...week, sentencesDone: 8 } });
    }
    if (method === 'POST' && path === '/home/events') {
      this.homeEvents.push(String(body.event));
      return route.fulfill({ status: 204 });
    }
    if (method === 'GET' && path === `/videos/${VIDEO_ID}/lesson`) return json(200, this.lesson());
    if (method === 'GET' && path === `/videos/${VIDEO_ID}/audio`) {
      if (this.source !== 'audio') return json(409, { type: 'urn:dictation:problem:not_audio', status: 409 });
      this.audioUrlRequests += 1;
      return json(200, { url: AUDIO_URL, expiresAt: new Date(Date.now() + 900_000).toISOString() });
    }
    if (method === 'POST' && path === '/sessions') return json(201, { id: this.id('33333333') });
    if (method === 'POST' && /^\/sessions\/[^/]+\/end$/.test(path)) return route.fulfill({ status: 204 });
    if (method === 'PUT' && path === `/progress/${VIDEO_ID}`) {
      this.currentSegmentIdx = Number(body.currentSegmentIdx);
      return route.fulfill({ status: 204 });
    }
    if (method === 'POST' && path === `/videos/${VIDEO_ID}/restart`) {
      // New pass at sentence 1; old attempts are kept (FR-032a).
      this.restarts += 1;
      this.passStartSeq = this.nextSeq();
      this.currentSegmentIdx = 0;
      return route.fulfill({ status: 204 });
    }
    if (method === 'POST' && path === '/attempts') {
      const open = this.openAttempt(String(body.segmentId));
      if (open) return json(200, progressOf(open));
      const attempt: StoredAttempt = {
        id: this.id('44444444'),
        segmentId: String(body.segmentId),
        status: 'in_progress',
        replaysFull: 0,
        replaysPartial: 0,
        partialRanges: [],
        submits: 0,
        hintLevel: 0,
        revealedWordIdx: [],
        timeSpentMs: 0,
        score: null,
        hintsUsed: [],
        seq: this.nextSeq(),
      };
      this.attempts.push(attempt);
      return json(201, progressOf(attempt));
    }
    const patch = /^\/attempts\/([^/]+)$/.exec(path);
    if (method === 'PATCH' && patch) {
      const attempt = this.attempts.find((a) => a.id === patch[1]);
      if (!attempt) return json(404, { title: 'Not found', status: 404 });
      if (attempt.status !== 'in_progress') return json(409, { title: 'Finished', status: 409 });
      if (!validHints(body)) return json(400, { title: 'Bad hintsUsed', status: 400 });
      this.patches.push(body);
      mergeProgress(attempt, body);
      return route.fulfill({ status: 204 });
    }
    const finish = /^\/attempts\/([^/]+)\/finish$/.exec(path);
    if (method === 'POST' && finish) {
      const attempt = this.attempts.find((a) => a.id === finish[1]);
      if (!attempt) return json(404, { title: 'Not found', status: 404 });
      if (!validHints((body.finalProgress ?? {}) as Record<string, unknown>))
        return json(400, { title: 'Bad hintsUsed', status: 400 });
      this.finishes.push(body);
      if (body.finalProgress) mergeProgress(attempt, body.finalProgress as Record<string, unknown>);
      attempt.status = body.outcome as Attempt['status'];
      // Like the api (H-11): 100 − 3 × replays − 10 × revealed words, minimum 10; else 0.
      attempt.score =
        body.outcome === 'completed'
          ? Math.max(10, 100 - 3 * attempt.replaysFull - 10 * attempt.revealedWordIdx.length)
          : 0;
      return json(200, {
        score: attempt.score,
        firstSubmitAccuracy: 1,
        lessonCompleted: this.lessonCompleted(),
      });
    }
    const segPatch = /^\/segments\/([^/]+)$/.exec(path);
    if (method === 'PATCH' && segPatch) {
      const segment = this.segments.find((s) => s.id === segPatch[1]);
      if (!segment) return json(404, { title: 'Not found', status: 404 });
      this.segmentPatches.push(body);
      segment.editedText = (body.editedText as string | null) ?? null;
      return json(200, segment);
    }
    if (method === 'POST' && /^\/segments\/[^/]+\/report$/.test(path)) return route.fulfill({ status: 204 });
    const answer = this.handleShadowing(method, path, body) ?? this.quiz?.handle(method, path, body);
    if (answer) {
      return answer.body === undefined ? route.fulfill({ status: answer.status }) : json(answer.status, answer.body);
    }
    return json(404, { title: `No stub for ${method} ${path}`, status: 404 });
  }

  private id(prefix: string) {
    return `${prefix}-0000-4000-8000-${String(this.nextSeq()).padStart(12, '0')}`;
  }

  private nextSeq() {
    this.seq += 1;
    return this.seq;
  }
}

function progressOf(a: StoredAttempt): Attempt {
  const { score: _score, seq: _seq, hintsUsed: _hintsUsed, ...progress } = a;
  return progress;
}

/** Like the api: `hintsUsed` items may only have `level`, `wordIdx` and `at` (else 400). */
function validHints(body: Record<string, unknown>): boolean {
  if (body.hintsUsed === undefined) return true;
  if (!Array.isArray(body.hintsUsed)) return false;
  return body.hintsUsed.every(
    (h) =>
      typeof h === 'object' &&
      h !== null &&
      Object.keys(h as object).every((k) => k === 'level' || k === 'wordIdx' || k === 'at'),
  );
}

/** Like the api: counts take the maximum, revealed words the union, lists the longer one. */
function mergeProgress(attempt: StoredAttempt, body: Record<string, unknown>) {
  for (const key of ['replaysFull', 'replaysPartial', 'submits', 'hintLevel', 'timeSpentMs'] as const) {
    if (typeof body[key] === 'number') attempt[key] = Math.max(attempt[key], body[key]);
  }
  if (Array.isArray(body.revealedWordIdx))
    attempt.revealedWordIdx = [
      ...new Set([...attempt.revealedWordIdx, ...(body.revealedWordIdx as number[])]),
    ];
  if (Array.isArray(body.partialRanges) && body.partialRanges.length >= attempt.partialRanges.length)
    attempt.partialRanges = body.partialRanges as TimeRange[];
  if (Array.isArray(body.hintsUsed) && body.hintsUsed.length >= attempt.hintsUsed.length)
    attempt.hintsUsed = body.hintsUsed as HintUse[];
}

export function seg(
  n: number,
  start: number,
  end: number,
  text: string,
  vi: string,
  properNouns: string[] = [],
): Segment {
  return {
    id: SEG(n),
    idx: n - 1,
    start,
    end,
    text,
    editedText: null,
    translationVi: vi,
    lowConfidenceWordIdx: [],
    properNouns,
    vocab: [],
  };
}

type Schemas = components['schemas'];

export const QUESTION = (n: number) => `55555555-5555-4555-8555-55555555555${n}`;
const TRY_ID = '66666666-6666-4666-8666-666666666666';
const QUIZ_LIMITS: Schemas['QuizLimits'] = { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] };

interface Answer {
  status: number;
  body?: unknown;
}

const problemOf = (status: number, code: string, extra: Record<string, unknown> = {}): Answer => ({
  status,
  body: { type: `urn:dictation:problem:${code}`, title: code, status, code, ...extra },
});

/**
 * The learner quiz routes of one lesson with three questions, with the rules of the api the page
 * relies on (contracts/learner-api.md). Its answers follow the OpenAPI schemas. The lesson is
 * short, so that a listen ends by itself in the stubbed player.
 */
export class FakeQuiz {
  readonly durationS = 4;
  readonly questions: Schemas['QuizQuestion'][] = [
    { id: QUESTION(1), type: 'main', text: 'What is the talk about?', options: ['Trains', 'Age', 'Money'] },
    { id: QUESTION(2), type: 'detail', text: 'How old is the speaker?', options: ['Twenty', 'Thirty', 'Forty'] },
    { id: QUESTION(3), type: 'inference', text: 'Where are they?', options: ['At home', 'At work', 'Outside'] },
  ];
  readonly correct: number[] = [1, 0, 2];
  readonly sentences: Schemas['QuizSentenceTime'][] = [
    { text: 'I am twenty years old.', start: 0.5, end: 2 },
    { text: 'We are sitting in the garden.', start: 2, end: 3.5 },
  ];
  open: Schemas['QuizTryState'] | null = null;
  readonly results: Schemas['QuizTryResult'][] = [];
  readonly savedTabs: string[] = [];
  private firstAnswers: Schemas['QuizAnswers'] | null = null;

  handle(method: string, path: string, body: Record<string, unknown>): Answer | null {
    if (method === 'GET' && path === `/videos/${VIDEO_ID}/quiz`) return { status: 200, body: this.read() };
    if (method === 'POST' && path === `/videos/${VIDEO_ID}/quiz/tries`) return { status: 200, body: this.start() };
    if (method === 'PUT' && path === `/videos/${VIDEO_ID}/tab`) {
      this.savedTabs.push(String(body.tab));
      return { status: 204 };
    }
    if (method === 'POST' && path === '/activity') return { status: 204 };
    const route = /^\/quiz-tries\/([^/]+)(\/listens|\/short-plays|\/submit)?$/.exec(path);
    if (!route) return null;
    const [, id, action] = route;
    const done = this.results.find((r) => r.tryId === id);
    if (method === 'GET' && !action) {
      return done ? { status: 200, body: done } : problemOf(404, 'quiz_try_not_found');
    }
    if (done && action === '/submit') return { status: 200, body: done };
    if (done) return problemOf(409, 'try_submitted');
    const open = this.open;
    if (!open || open.id !== id) return problemOf(404, 'quiz_try_not_found');
    if (method === 'POST' && action === '/listens') return this.listen(open);
    if (method === 'PATCH' && !action) return this.save(open, body);
    if (method === 'POST' && action === '/short-plays') return this.shortPlay(open, Number(body.startS));
    if (method === 'POST' && action === '/submit') return this.submit(open, body.confirmBlank === true);
    return null;
  }

  private read(): Schemas['Quiz'] {
    const summary = (r: Schemas['QuizTryResult'] | undefined): Schemas['QuizResultSummary'] | null =>
      r
        ? {
            tryId: r.tryId,
            number: r.number,
            firstScore: r.firstScore,
            finalScore: r.finalScore,
            total: r.total,
            submittedAt: r.submittedAt,
          }
        : null;
    return {
      lesson: {
        videoId: VIDEO_ID,
        title: 'Small talk',
        source: 'youtube',
        youtubeId: 'abcdefghijk',
        durationS: this.durationS,
        level: 'B1',
        levelIsEstimate: false,
      },
      state: 'ready',
      canRecreate: false,
      lastTab: null,
      hasDictationProgress: false,
      limits: QUIZ_LIMITS,
      questions: this.questions,
      openTry: this.open,
      results: { first: summary(this.results[0]), latest: summary(this.results.at(-1)) },
    };
  }

  private start(): Schemas['QuizTryState'] {
    this.open ??= {
      id: TRY_ID,
      number: this.results.length + 1,
      answers: {},
      listensStarted: 0,
      listensFinished: 0,
      shortPlaysUsed: 0,
      positionS: 0,
      shortParts: [],
    };
    return this.open;
  }

  private listen(open: Schemas['QuizTryState']): Answer {
    if (open.listensStarted === open.listensFinished) {
      if (open.listensStarted >= QUIZ_LIMITS.listens) return problemOf(409, 'listen_limit');
      // The first answers are fixed when the second listen starts.
      if (open.listensStarted === 1) this.firstAnswers = { ...open.answers };
      open.listensStarted += 1;
      open.positionS = 0;
    }
    return { status: 200, body: open };
  }

  private save(open: Schemas['QuizTryState'], body: Record<string, unknown>): Answer {
    const known = ['answers', 'positionS', 'listenEnded'];
    if (Object.keys(body).some((k) => !known.includes(k))) return problemOf(400, 'validation_error');
    const save = body as Schemas['QuizTrySaveRequest'];
    Object.assign(open.answers, save.answers ?? {});
    if (open.listensStarted > open.listensFinished) {
      open.positionS = Math.max(open.positionS, save.positionS ?? 0);
      if (save.listenEnded) {
        open.listensFinished += 1;
        open.positionS = 0;
      }
    }
    if (open.listensFinished >= QUIZ_LIMITS.listens) {
      open.shortParts = [
        { startS: 0, endS: 2 },
        { startS: 2, endS: this.durationS },
      ];
    }
    return { status: 200, body: open };
  }

  private shortPlay(open: Schemas['QuizTryState'], startS: number): Answer {
    if (open.listensFinished < QUIZ_LIMITS.listens) return problemOf(409, 'short_plays_locked');
    if (!open.shortParts.some((p) => p.startS === startS)) return problemOf(400, 'validation_error');
    if (open.shortPlaysUsed >= QUIZ_LIMITS.shortPlays) return problemOf(409, 'short_play_limit');
    open.shortPlaysUsed += 1;
    return { status: 200, body: open };
  }

  private submit(open: Schemas['QuizTryState'], confirmBlank: boolean): Answer {
    if (open.listensFinished < 1) return problemOf(409, 'listen_not_finished');
    const blank = this.questions.filter((q) => open.answers[q.id] === undefined).map((q) => q.id);
    if (blank.length > 0 && !confirmBlank) return problemOf(409, 'blank_answers', { questionIds: blank });
    const first = this.firstAnswers ?? open.answers;
    const score = (answers: Schemas['QuizAnswers']) =>
      Math.round(
        (this.questions.filter((q, i) => answers[q.id] === this.correct[i]).length / this.questions.length) * 100,
      );
    const result: Schemas['QuizTryResult'] = {
      tryId: open.id,
      number: open.number,
      firstScore: score(first),
      finalScore: score(open.answers),
      total: this.questions.length,
      listensUsed: open.listensStarted,
      shortPlaysUsed: open.shortPlaysUsed,
      submittedAt: new Date().toISOString(),
      questions: this.questions.map((q, i) => ({
        id: q.id,
        text: q.text,
        options: q.options,
        firstAnswer: first[q.id] ?? null,
        finalAnswer: open.answers[q.id] ?? null,
        correct: this.correct[i] ?? 0,
        evidence: [this.sentences[i % this.sentences.length]!],
        removed: false,
        reported: false,
        reportable: false,
      })),
      transcript: this.sentences,
    };
    this.results.push(result);
    this.open = null;
    return { status: 200, body: result };
  }
}

/**
 * Stub of the YouTube IFrame API: a player whose clock runs while "playing". It records calls
 * in `window.__ytCalls`, reports play, pause and end through `onStateChange` and calls
 * `onYouTubeIframeAPIReady` like the real script. The media ends only when
 * `window.__ytDurationS` is set.
 */
const YT_STUB = `
(() => {
  window.__ytCalls = [];
  function Player(el, opts) {
    const host = typeof el === 'string' ? document.getElementById(el) : el;
    const frame = document.createElement('div');
    frame.setAttribute('data-testid', 'yt-stub');
    frame.setAttribute('data-vars', JSON.stringify(opts.playerVars || {}));
    host.replaceWith(frame);
    let base = 0, since = null, rate = 1, endTimer;
    const end = window.__ytDurationS || Infinity;
    const now = () => performance.now() / 1000;
    const time = () => Math.min(end, since === null ? base : base + (now() - since) * rate);
    // YT.PlayerState: ENDED 0, PLAYING 1, PAUSED 2.
    const report = (data) => setTimeout(() => opts.events && opts.events.onStateChange && opts.events.onStateChange({ target: self, data }), 0);
    const armEnd = () => {
      clearTimeout(endTimer);
      if (since === null || end === Infinity) return;
      endTimer = setTimeout(() => { base = end; since = null; report(0); }, ((end - time()) / rate) * 1000);
    };
    const self = {
      seekTo(s) { window.__ytCalls.push('seek ' + s.toFixed(2)); base = s; if (since !== null) since = now(); armEnd(); },
      playVideo() { window.__ytCalls.push('play'); if (since === null) since = now(); armEnd(); report(1); },
      pauseVideo() { window.__ytCalls.push('pause'); base = time(); since = null; armEnd(); report(2); },
      getCurrentTime() { return time(); },
      setPlaybackRate(r) { window.__ytCalls.push('rate ' + r); base = time(); if (since !== null) since = now(); rate = r; armEnd(); },
      getPlaybackRate() { return rate; },
      getAvailablePlaybackRates() { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]; },
      getIframe() { return frame; },
      destroy() { clearTimeout(endTimer); frame.remove(); },
    };
    setTimeout(() => opts.events && opts.events.onReady && opts.events.onReady({ target: self }), 0);
    return self;
  }
  window.YT = { Player, PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } };
  if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady();
})();
`;

/**
 * A WAV file of `seconds` of a quiet 220 Hz tone (8 kHz, mono, 16 bit). It stands in for the
 * lesson's M4A: Playwright's Chromium has no AAC decoder, and the controller only needs a media
 * clock that plays, seeks and stops.
 */
export function wavFixture(seconds = 12): Buffer {
  const rate = 8000;
  const samples = rate * seconds;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 2000), 44 + i * 2);
  }
  return buf;
}

/** Serves `file` with HTTP Range support, like the object store. */
async function serveRange(route: Route, request: Request, file: Buffer, contentType: string) {
  const range = /^bytes=(\d*)-(\d*)$/.exec((await request.allHeaders()).range ?? '');
  if (!range) {
    return route.fulfill({
      status: 200,
      headers: { 'content-type': contentType, 'accept-ranges': 'bytes' },
      body: file,
    });
  }
  const start = range[1] ? Number(range[1]) : 0;
  const end = range[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
  return route.fulfill({
    status: 206,
    headers: {
      'content-type': contentType,
      'accept-ranges': 'bytes',
      'content-range': `bytes ${start}-${end}/${file.length}`,
    },
    body: file.subarray(start, end + 1),
  });
}

export async function prepare(context: BrowserContext, backend: FakeBackend) {
  if (backend.quiz) {
    await context.addInitScript((seconds) => {
      Object.assign(window, { __ytDurationS: seconds });
    }, backend.quiz.durationS);
  }
  // No real network: block everything external except the stubbed YouTube script.
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  const wav = wavFixture();
  await context.route(AUDIO_URL, (route, request) => serveRange(route, request, wav, 'audio/wav'));
  await context.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: YT_STUB }),
  );
  // Only the backend: Vite also serves source files under /src/api/.
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route, request) => backend.handle(route, request),
  );
}

export const lessonUrl = `/videos/${VIDEO_ID}`;
export const answerBox = (page: Page) => page.getByRole('textbox', { name: 'Câu bạn nghe được' });
export const counter = (page: Page) => page.getByTestId('attempt-counts');
export const result = (page: Page) => page.getByTestId('sentence-result');
