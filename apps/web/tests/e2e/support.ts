// Shared e2e support: an in-memory backend (route interception) and a stub of the YouTube
// IFrame API, so the specs run without the api and without the internet.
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
  /** `audio` makes the lesson an audio lesson played from `AUDIO_URL` (spec 002 US2). */
  source: 'youtube' | 'audio' = 'youtube';
  audioUrlRequests = 0;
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

  async handle(route: Route, request: Request) {
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    const body = request.postData()
      ? (JSON.parse(request.postData() ?? '{}') as Record<string, unknown>)
      : {};
    const json = (status: number, data: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (method === 'POST' && path === '/auth/refresh')
      return json(200, { accessToken: 'test-token', expiresIn: 900 });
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

/**
 * Stub of the YouTube IFrame API: a player whose clock runs while "playing". It records calls
 * in `window.__ytCalls` and calls `onYouTubeIframeAPIReady` like the real script.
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
    let base = 0, since = null, rate = 1;
    const now = () => performance.now() / 1000;
    const time = () => since === null ? base : base + (now() - since) * rate;
    const self = {
      seekTo(s) { window.__ytCalls.push('seek ' + s.toFixed(2)); base = s; if (since !== null) since = now(); },
      playVideo() { window.__ytCalls.push('play'); if (since === null) since = now(); },
      pauseVideo() { window.__ytCalls.push('pause'); base = time(); since = null; },
      getCurrentTime() { return time(); },
      setPlaybackRate(r) { window.__ytCalls.push('rate ' + r); base = time(); if (since !== null) since = now(); rate = r; },
      getAvailablePlaybackRates() { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]; },
      getIframe() { return frame; },
      destroy() { frame.remove(); },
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
