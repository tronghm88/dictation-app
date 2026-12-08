// US2 end to end (T065): desktop dictation at hint level 0 with a stubbed YouTube player and a
// stubbed backend (route interception), so it runs without the api and without the internet.
import { devices, expect, test } from '@playwright/test';
import type { BrowserContext, Page, Request, Route } from '@playwright/test';

const VIDEO_ID = '11111111-1111-4111-8111-111111111111';
const SEG = (n: number) => `22222222-2222-4222-8222-00000000000${n}`;

interface Segment {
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

interface Attempt {
  id: string;
  segmentId: string;
  status: 'in_progress' | 'completed' | 'skipped' | 'revealed';
  replaysFull: number;
  replaysPartial: number;
  submits: number;
  hintLevel: number;
  revealedWordIdx: number[];
}

/** In-memory backend shared by every browser context of the test (like one real server). */
class FakeBackend {
  segments: Segment[] = [
    seg(1, 1, 2.5, 'I am 20.', 'Tôi 20 tuổi.'),
    seg(2, 3, 5, 'She sells sea shells.', 'Cô ấy bán vỏ sò.'),
    seg(3, 6, 8.5, 'The weather is nice today.', 'Hôm nay trời đẹp.'),
  ];
  attempts: Attempt[] = [];
  currentSegmentIdx = 0;
  patches: Record<string, unknown>[] = [];
  finishes: Record<string, unknown>[] = [];
  segmentPatches: Record<string, unknown>[] = [];
  private seq = 0;

  lesson() {
    const current = this.segments[this.currentSegmentIdx];
    const open = this.attempts.find((a) => a.segmentId === current?.id && a.status === 'in_progress') ?? null;
    return {
      video: { id: VIDEO_ID, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready', durationS: 60 },
      segments: this.segments,
      progress: { currentSegmentIdx: this.currentSegmentIdx, openAttempt: open },
      segmentStatus: this.segments.map((s) => {
        const latest = this.attempts.filter((a) => a.segmentId === s.id).at(-1);
        return { segmentId: s.id, status: latest?.status ?? 'none' };
      }),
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
    if (method === 'POST' && path === '/sessions') return json(201, { id: this.id('33333333') });
    if (method === 'POST' && /^\/sessions\/[^/]+\/end$/.test(path)) return route.fulfill({ status: 204 });
    if (method === 'PUT' && path === `/progress/${VIDEO_ID}`) {
      this.currentSegmentIdx = Number(body.currentSegmentIdx);
      return route.fulfill({ status: 204 });
    }
    if (method === 'POST' && path === '/attempts') {
      const open = this.attempts.find((a) => a.segmentId === body.segmentId && a.status === 'in_progress');
      if (open) return json(200, open);
      const attempt: Attempt = {
        id: this.id('44444444'),
        segmentId: String(body.segmentId),
        status: 'in_progress',
        replaysFull: 0,
        replaysPartial: 0,
        submits: 0,
        hintLevel: 0,
        revealedWordIdx: [],
      };
      this.attempts.push(attempt);
      return json(201, attempt);
    }
    const patch = /^\/attempts\/([^/]+)$/.exec(path);
    if (method === 'PATCH' && patch) {
      const attempt = this.attempts.find((a) => a.id === patch[1]);
      if (!attempt) return json(404, { title: 'Not found', status: 404 });
      if (attempt.status !== 'in_progress') return json(409, { title: 'Finished', status: 409 });
      this.patches.push(body);
      Object.assign(
        attempt,
        pick(body, ['replaysFull', 'replaysPartial', 'submits', 'hintLevel', 'revealedWordIdx']),
      );
      return route.fulfill({ status: 204 });
    }
    const finish = /^\/attempts\/([^/]+)\/finish$/.exec(path);
    if (method === 'POST' && finish) {
      const attempt = this.attempts.find((a) => a.id === finish[1]);
      if (!attempt) return json(404, { title: 'Not found', status: 404 });
      this.finishes.push(body);
      attempt.status = body.outcome as Attempt['status'];
      const score = body.outcome === 'completed' ? 100 : 0;
      return json(200, { score, firstSubmitAccuracy: 1, lessonCompleted: false });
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
    this.seq += 1;
    return `${prefix}-0000-4000-8000-${String(this.seq).padStart(12, '0')}`;
  }
}

function seg(n: number, start: number, end: number, text: string, vi: string): Segment {
  return {
    id: SEG(n),
    idx: n - 1,
    start,
    end,
    text,
    editedText: null,
    translationVi: vi,
    lowConfidenceWordIdx: [],
    properNouns: [],
    vocab: [],
  };
}

function pick(obj: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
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

async function prepare(context: BrowserContext, backend: FakeBackend) {
  // No real network: block everything external except the stubbed YouTube script.
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: YT_STUB }),
  );
  // Only the backend: Vite also serves source files under /src/api/.
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route, request) => backend.handle(route, request),
  );
}

const lessonUrl = `/videos/${VIDEO_ID}`;
const answerBox = (page: Page) => page.getByRole('textbox', { name: 'Câu bạn nghe được' });
const counter = (page: Page) => page.getByTestId('attempt-counts');
const result = (page: Page) => page.getByTestId('sentence-result');

test('desktop dictation: check, skip, correct the answer, resume in a new browser', async ({ browser }) => {
  const backend = new FakeBackend();
  const desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(desktop, backend);
  const page = await desktop.newPage();
  await page.goto(lessonUrl);

  await expect(page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(page.getByText('Câu 1 / 3')).toBeVisible();
  // Captions are off in the player (H-10).
  await expect(page.getByTestId('yt-stub')).toHaveAttribute('data-vars', /"cc_load_policy":0/);

  // Sentence 1: play (first play is not counted), type "I'm twenty", Enter → correct.
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ytCalls: string[] }).__ytCalls))
    .toContain('seek 0.80');
  await expect(counter(page)).toHaveText('nghe lại 0 lần / kiểm tra 0 lần');
  await answerBox(page).fill("I'm twenty");
  await answerBox(page).press('Enter');
  await expect(result(page).getByText('Chính xác!')).toBeVisible();
  await expect(result(page).getByText('Tôi 20 tuổi.')).toBeVisible();
  await expect.poll(() => backend.finishes.length).toBe(1);
  expect(backend.finishes[0]).toMatchObject({ outcome: 'completed', firstSubmitText: "I'm twenty" });

  // Enter again → next sentence.
  await page.keyboard.press('Enter');
  await expect(page.getByText('Câu 2 / 3')).toBeVisible();
  await expect.poll(() => backend.currentSegmentIdx).toBe(1);

  // Sentence 2: skip, then correct the answer to 6 words.
  await page.getByRole('button', { name: 'Bỏ qua' }).click();
  await expect(result(page).getByText('Đã bỏ qua')).toBeVisible();
  await expect(result(page).getByText('She sells sea shells.')).toBeVisible();
  await page.getByRole('button', { name: 'Sửa đáp án' }).click();
  await page.getByRole('textbox', { name: 'Đáp án đúng' }).fill('She sells shells on the shore.');
  await page.getByRole('button', { name: 'Lưu đáp án' }).click();
  await expect(result(page).getByText('She sells shells on the shore.')).toBeVisible();
  expect(backend.segmentPatches).toEqual([{ editedText: 'She sells shells on the shore.' }]);

  // Redo the corrected sentence: grading uses the corrected answer (F-16).
  await page.getByRole('button', { name: 'Làm lại câu này' }).click();
  await answerBox(page).fill('she sells shells on the shore');
  await answerBox(page).press('Enter');
  await expect(result(page).getByText('Chính xác!')).toBeVisible();

  // Sentence 3: two replays and one wrong check, then leave.
  await page.keyboard.press('Enter');
  await expect(page.getByText('Câu 3 / 3')).toBeVisible();
  await page.getByRole('button', { name: 'Nghe lại câu' }).click();
  await answerBox(page).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(counter(page)).toHaveText('nghe lại 2 lần / kiểm tra 0 lần');
  await answerBox(page).fill('the whether is');
  await answerBox(page).press('Enter');
  await expect(page.getByText('Chưa đúng')).toBeVisible();
  await expect(counter(page)).toHaveText('nghe lại 2 lần / kiểm tra 1 lần');
  await expect
    .poll(() => backend.patches.some((p) => p.replaysFull === 2 && p.submits === 1), { timeout: 5000 })
    .toBe(true);
  // Typed text is never saved while practising (clarification Q3).
  expect(JSON.stringify(backend.patches)).not.toContain('whether');
  await desktop.close();

  // Another browser: same sentence, counts restored, empty input (FR-032, FR-032b).
  const other = await browser.newContext({ ...devices['Desktop Chrome'] });
  await prepare(other, backend);
  const page2 = await other.newPage();
  await page2.goto(lessonUrl);
  await expect(page2.getByText('Câu 3 / 3')).toBeVisible();
  await expect(counter(page2)).toHaveText('nghe lại 2 lần / kiểm tra 1 lần');
  await expect(answerBox(page2)).toHaveValue('');
  await other.close();
});

test('phone: shows the desktop-only message and no player or input (FR-082)', async ({ browser }) => {
  const backend = new FakeBackend();
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  await prepare(phone, backend);
  const page = await phone.newPage();
  await page.goto(lessonUrl);

  await expect(page.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByTestId('yt-stub')).toHaveCount(0);
  await phone.close();
});
