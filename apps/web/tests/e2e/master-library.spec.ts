// Spec 004 end to end (T085): library access, the daily quota, cancelling a waiting lesson, the
// admin library (add a link, set category, level and tags), the learner library filters and a
// learner suggestion approved by the admin. The backend is an in-memory fake (route
// interception) with the shapes of packages/contracts/openapi.yaml, so no api is needed. Lesson
// paths the fake does not know fall through to the FakeBackend of support.ts.
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page, Route } from '@playwright/test';
import type { components } from '@dictation/contracts';
import { FakeBackend, VIDEO_ID, prepare } from './support';

type Schemas = components['schemas'];
type Video = Schemas['Video'];
type Cefr = Schemas['Cefr'];
type Category = Schemas['Category'];
type LevelEstimate = Schemas['LevelEstimate'];
type LibraryItem = Schemas['AdminLibraryDetail'];
type Suggestion = Schemas['AdminSuggestionDetail'];
type MetaRequest = Schemas['LibraryMetaRequest'];
type InfoRequest = Schemas['InfoSaveRequest'];

const NOW = '2026-12-13T08:00:00.000Z';
const NEWS: Category = { id: '66666666-6666-4666-8666-000000000001', name: 'Tin tức' };
const TRAVEL: Category = { id: '66666666-6666-4666-8666-000000000002', name: 'Du lịch' };
const LIB = (n: number) => `55555555-5555-4555-8555-00000000000${n}`;
const SUGGESTION_ID = '77777777-7777-4777-8777-000000000001';

const estimate = (level: Cefr): LevelEstimate => ({
  level,
  confidence: 'medium',
  reasons: ['Nói chậm, câu ngắn.'],
  hardWords: ['forecast'],
  metrics: { wpm: 120, meanWords: 9, unclearShare: 0.05, words: 400 },
  promptVersion: 'test-1',
  model: 'test-model',
  createdAt: NOW,
});

function libraryItem(n: number, fields: Partial<LibraryItem>): LibraryItem {
  return {
    id: LIB(n),
    title: null,
    source: 'youtube',
    durationS: 300,
    status: 'ready',
    origin: 'admin_link',
    movedFrom: null,
    category: null,
    cefrLevel: null,
    tags: [],
    levelEstimate: null,
    learnersStarted: 0,
    createdAt: NOW,
    removedAt: null,
    sentences: [{ idx: 0, text: 'Good morning.', translationVi: 'Chào buổi sáng.' }],
    ...fields,
  };
}

interface Learner {
  libraryAccess: boolean;
  quota: number | null;
  usedToday: number;
  /** Own lessons, newest first. */
  videos: Video[];
  /** Query strings of every `GET /videos` of this learner, in order. */
  listQueries: URLSearchParams[];
  filterRequests: number;
}

const learner = (libraryAccess: boolean, videos: Video[] = []): Learner => ({
  libraryAccess,
  quota: 1,
  usedToday: 0,
  videos,
  listQueries: [],
  filterRequests: 0,
});

const ownReady = (id: string, title: string): Video => ({
  id,
  source: 'youtube',
  youtubeId: 'abcdefghijk',
  title,
  durationS: 60,
  status: 'ready',
  lastError: null,
  errorCode: null,
  createdAt: NOW,
  origin: 'mine',
  category: null,
  level: null,
  levelEstimate: null,
  tags: [],
  canCorrect: true,
  suggestion: null,
  progress: null,
  cancellable: false,
});

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const problem = (route: Route, status: number, code: string, extra: object = {}) =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type: `urn:dictation:problem:${code}`, title: code, status, ...extra }),
  });

/** One in-memory server for every browser context of a test (learners and the admin). */
class LibraryBackend {
  libraryEnabled = true;
  learners: Record<string, Learner> = {};
  library: LibraryItem[] = [];
  categories: Category[] = [NEWS, TRAVEL];
  suggestions: Suggestion[] = [];
  /** Bodies of `POST /admin/library/youtube`, `PUT /admin/library/{id}/editor/info` and approvals. */
  libraryAdds: unknown[] = [];
  infoPuts: InfoRequest[] = [];
  approvals: MetaRequest[] = [];
  /** Own lessons in the worker queue (FR-028: the position counts these). */
  queuedBefore = 2;
  private seq = 0;

  private nextId(prefix: string) {
    this.seq += 1;
    return `${prefix}-0000-4000-8000-${String(this.seq).padStart(12, '0')}`;
  }

  private readable(who: Learner) {
    return this.libraryEnabled && who.libraryAccess;
  }

  private libraryVideos() {
    return this.library.filter((l) => l.status === 'ready' && l.removedAt === null);
  }

  /** `Video` of a library lesson as a learner sees it. */
  private asVideo(l: LibraryItem): Video {
    return {
      id: l.id,
      source: l.source,
      youtubeId: l.source === 'youtube' ? 'lllllllllll' : null,
      title: l.title,
      durationS: l.durationS,
      status: l.status,
      lastError: null,
      errorCode: null,
      createdAt: l.createdAt,
      origin: 'library',
      category: l.category,
      level: l.cefrLevel,
      levelEstimate: null,
      tags: l.tags,
      canCorrect: false,
      suggestion: null,
      progress: null,
      cancellable: false,
    };
  }

  /** Like the api: filters apply to library lessons only; every tag must match. */
  private list(who: Learner, q: URLSearchParams): Video[] {
    const origin = q.get('origin');
    const categoryId = q.get('categoryId');
    const level = q.get('level');
    const tags = q.getAll('tag');
    const own = origin === 'library' ? [] : who.videos;
    const library =
      origin === 'mine' || !this.readable(who)
        ? []
        : this.libraryVideos()
            .filter((l) => !categoryId || (categoryId === 'none' ? l.category === null : l.category?.id === categoryId))
            .filter((l) => !level || l.cefrLevel === level)
            .filter((l) => tags.every((t) => l.tags.includes(t)))
            .map((l) => this.asVideo(l));
    return [...own, ...library];
  }

  private limits(who: Learner): Schemas['MyLimits'] {
    return {
      dailyLessonQuota: who.quota,
      usedToday: who.usedToday,
      resetsAt: '2026-12-13T17:00:00.000Z',
      libraryAccess: who.libraryAccess,
      libraryEnabled: this.libraryEnabled,
      maxYoutubeMin: 30,
      maxAudioMb: 50,
      maxAudioMin: 30,
    };
  }

  private filters(): Schemas['LibraryFilters'] {
    const lessons = this.libraryVideos();
    const categories = this.categories.filter((c) => lessons.some((l) => l.category?.id === c.id));
    const levels = [...new Set(lessons.flatMap((l) => (l.cefrLevel ? [l.cefrLevel] : [])))].sort();
    const tags = [...new Set(lessons.flatMap((l) => l.tags))].sort();
    return { categories, levels, tags };
  }

  /** `GET /library/categories` (fast 20261214-203557): ready lessons per category, admin order. */
  private libraryCategories() {
    const lessons = this.libraryVideos();
    const count = (id: string | null) => lessons.filter((l) => (l.category?.id ?? null) === id).length;
    return {
      categories: this.categories
        .map((c) => ({ ...c, lessonCount: count(c.id) }))
        .filter((c) => c.lessonCount > 0),
      uncategorizedCount: count(null),
    };
  }

  /** `EditorVideo` of a library lesson (the admin editor's Info tab). */
  private editorVideo(l: LibraryItem): Schemas['EditorVideo'] {
    return {
      id: l.id,
      source: l.source,
      youtubeId: l.source === 'youtube' ? 'lllllllllll' : null,
      durationS: l.durationS,
      title: l.title,
      cefrLevel: l.cefrLevel,
      categoryId: l.category?.id ?? null,
      tags: l.tags,
      levelEstimate: l.levelEstimate ? { level: l.levelEstimate.level, reasons: l.levelEstimate.reasons } : null,
      infoUpdatedAt: null,
    };
  }

  /** The worker prepared a library lesson. */
  prepared(id: string, fields: Partial<LibraryItem>) {
    const item = this.library.find((l) => l.id === id);
    if (item) Object.assign(item, { status: 'ready' }, fields);
  }

  async learnerApi(route: Route, who: Learner) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    const body = (request.postData() ? JSON.parse(request.postData() ?? '{}') : {}) as Record<string, unknown>;

    if (method === 'GET' && path === '/me/limits') return json(route, 200, this.limits(who));
    if (method === 'GET' && path === '/library/filters') {
      who.filterRequests += 1;
      return this.readable(who) ? json(route, 200, this.filters()) : problem(route, 404, 'not_found');
    }
    if (method === 'GET' && path === '/library/categories') {
      return this.readable(who) ? json(route, 200, this.libraryCategories()) : problem(route, 404, 'not_found');
    }
    if (method === 'GET' && path === '/videos') {
      who.listQueries.push(url.searchParams);
      return json(route, 200, this.list(who, url.searchParams));
    }
    if (method === 'POST' && path === '/videos') {
      if (who.quota !== null && who.usedToday >= who.quota) {
        return problem(route, 409, 'quota_reached', {
          detail: 'Daily lesson quota reached',
          quota: who.quota,
          resetsAt: '2026-12-13T17:00:00.000Z',
        });
      }
      who.usedToday += 1;
      const youtubeId = new URL(String(body.url)).searchParams.get('v');
      const video: Video = {
        ...ownReady(this.nextId('88888888'), ''),
        youtubeId,
        title: null,
        durationS: null,
        status: 'queued',
        progress: { stage: 'waiting', queuePosition: this.queuedBefore + 1, capReached: false },
        cancellable: true,
      };
      who.videos.unshift(video);
      return json(route, 201, video);
    }
    const one = /^\/videos\/([^/]+)$/.exec(path);
    if (method === 'DELETE' && one) {
      const video = who.videos.find((v) => v.id === one[1]);
      if (!video) return problem(route, 404, 'not_found');
      if (video.status === 'processing') return problem(route, 409, 'already_started');
      who.videos = who.videos.filter((v) => v !== video);
      // Cancelling a waiting lesson gives the slot back (FR-028a).
      if (video.status === 'queued') who.usedToday -= 1;
      return route.fulfill({ status: 204 });
    }
    const lesson = /^\/videos\/([^/]+)\/lesson$/.exec(path);
    if (method === 'GET' && lesson && this.library.some((l) => l.id === lesson[1])) {
      // A library lesson is "not found" for a learner who cannot read the library (SC-003).
      if (!this.readable(who)) return problem(route, 404, 'not_found');
    }
    const suggest = /^\/videos\/([^/]+)\/suggest$/.exec(path);
    if (method === 'POST' && suggest) {
      const video = who.videos.find((v) => v.id === suggest[1]);
      if (!video || !this.readable(who)) return problem(route, 404, 'not_found');
      if (video.suggestion) return problem(route, 409, 'already_suggested');
      video.suggestion = { status: 'pending' };
      this.suggestions.push({
        id: SUGGESTION_ID,
        status: 'pending',
        createdAt: NOW,
        learner: 'an***@example.com',
        lesson: {
          id: String(video.id),
          title: video.title ?? null,
          source: video.source ?? 'youtube',
          durationS: video.durationS ?? null,
        },
        levelEstimate: estimate('A2'),
        sentences: [
          { idx: 0, text: 'I am 20.', translationVi: 'Tôi 20 tuổi.' },
          { idx: 1, text: 'She sells sea shells.', translationVi: 'Cô ấy bán vỏ sò.' },
        ],
      });
      return json(route, 201, { status: 'pending' });
    }
    // Lesson, attempts, sessions, refresh: the FakeBackend of support.ts.
    return route.fallback();
  }

  async adminApi(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/admin/, '');
    const method = request.method();
    const body = (request.postData() ? JSON.parse(request.postData() ?? '{}') : {}) as Record<string, unknown>;

    if (method === 'GET' && path === '/session')
      return json(route, 200, { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 });
    if (method === 'GET' && path === '/library') {
      const items = this.library.map(({ sentences: _sentences, ...item }) => item).reverse();
      return json(route, 200, { items, page: 1, pageSize: 50, total: items.length });
    }
    if (method === 'POST' && path === '/library/youtube') {
      this.libraryAdds.push(body);
      const item = libraryItem(this.library.length + 1, { status: 'queued', durationS: null, sentences: [] });
      this.library.push(item);
      const { sentences: _sentences, ...rest } = item;
      return json(route, 201, rest);
    }
    if (method === 'PUT' && path === '/library/category') {
      const { videoIds, categoryId } = body as { videoIds: string[]; categoryId: string | null };
      const category = this.categories.find((c) => c.id === categoryId) ?? null;
      for (const item of this.library) if (videoIds.includes(item.id)) item.category = category;
      return json(route, 200, { updated: videoIds.length });
    }
    const detail = /^\/library\/([^/]+)$/.exec(path);
    if (method === 'GET' && detail) {
      const item = this.library.find((l) => l.id === detail[1]);
      return item ? json(route, 200, item) : problem(route, 404, 'not_found');
    }
    // Category, level and tags are set in the editor's Info tab (spec 005; the meta route is gone).
    const editor = /^\/library\/([^/]+)\/editor$/.exec(path);
    if (method === 'GET' && editor) {
      const item = this.library.find((l) => l.id === editor[1]);
      if (!item || item.status !== 'ready') return problem(route, 404, 'not_found');
      return json(route, 200, {
        video: this.editorVideo(item),
        timeline: { version: 0, savedAt: null, savedBy: null, sentences: [] },
        config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
      });
    }
    const info = /^\/library\/([^/]+)\/editor\/info$/.exec(path);
    if (method === 'PUT' && info) {
      const item = this.library.find((l) => l.id === info[1]);
      if (!item) return problem(route, 404, 'not_found');
      const req = body as unknown as InfoRequest;
      this.infoPuts.push(req);
      item.title = req.title;
      item.category = this.categories.find((c) => c.id === req.categoryId) ?? null;
      item.cefrLevel = req.cefrLevel;
      item.tags = req.tags;
      return json(route, 200, { ...this.editorVideo(item), infoUpdatedAt: NOW });
    }
    if (method === 'GET' && path === '/reports/count') return json(route, 200, { open: 0, byVideo: {} });
    if (method === 'GET' && path === '/categories') {
      const items = this.categories.map((c, i) => ({
        ...c,
        position: i + 1,
        lessonCount: this.library.filter((l) => l.category?.id === c.id).length,
      }));
      return json(route, 200, { items });
    }
    if (method === 'GET' && path === '/tags') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const all = [...new Set(this.library.flatMap((l) => l.tags))].sort();
      return json(route, 200, { items: all.filter((t) => t.startsWith(prefix)) });
    }
    if (method === 'GET' && path === '/suggestions') {
      const status = url.searchParams.get('status') ?? 'pending';
      const items = this.suggestions
        .filter((s) => s.status === status)
        .map(({ sentences: _sentences, ...s }) => s);
      const pendingCount = this.suggestions.filter((s) => s.status === 'pending').length;
      return json(route, 200, { items, pendingCount });
    }
    const suggestion = /^\/suggestions\/([^/]+)$/.exec(path);
    if (method === 'GET' && suggestion) {
      const s = this.suggestions.find((x) => x.id === suggestion[1]);
      return s ? json(route, 200, s) : problem(route, 404, 'not_found');
    }
    const approve = /^\/suggestions\/([^/]+)\/approve$/.exec(path);
    if (method === 'POST' && approve) {
      const s = this.suggestions.find((x) => x.id === approve[1]);
      if (!s) return problem(route, 404, 'not_found');
      if (s.status !== 'pending') return problem(route, 409, 'status_changed');
      const req = body as unknown as MetaRequest;
      this.approvals.push(req);
      s.status = 'approved';
      // The lesson is copied into the library (research R4); the learner keeps their own.
      const copy = libraryItem(this.library.length + 1, {
        title: s.lesson.title,
        origin: 'suggestion',
        category: this.categories.find((c) => c.id === req.categoryId) ?? null,
        cefrLevel: req.cefrLevel,
        tags: req.tags,
      });
      this.library.push(copy);
      for (const who of Object.values(this.learners))
        for (const v of who.videos) if (v.id === s.lesson.id) v.suggestion = { status: 'approved' };
      return json(route, 200, { libraryVideoId: copy.id, autoRejected: 0 });
    }
    return problem(route, 404, 'not_found');
  }
}

/** A signed-in learner: support.ts stubs (refresh, lesson, YouTube) plus the library fake. */
async function openLearner(browser: Browser, backend: LibraryBackend, key: string) {
  const who = backend.learners[key];
  if (!who) throw new Error(`No learner ${key}`);
  const context = await browser.newContext();
  await prepare(context, new FakeBackend());
  // Registered last, so it runs first; unknown paths fall back to the FakeBackend.
  await context.route(
    (url) => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/admin/'),
    (route) => backend.learnerApi(route, who),
  );
  const page = await context.newPage();
  return { context, page, who };
}

/** The admin with a session cookie (simulated: `/admin/session` answers 200). */
async function openAdmin(browser: Browser, backend: LibraryBackend) {
  const context: BrowserContext = await browser.newContext();
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route(
    (url) => url.pathname.startsWith('/api/admin/'),
    (route) => backend.adminApi(route),
  );
  const page = await context.newPage();
  return { context, page };
}

const row = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const lastQuery = (who: Learner) => who.listQueries.at(-1)?.toString();

/** A tab of "Luyện nghe". */
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Luyện nghe' }).getByRole('link', { name });

test('a learner with library access sees library lessons; a learner without it does not', async ({
  browser,
}) => {
  const backend = new LibraryBackend();
  backend.library.push(
    libraryItem(1, { title: 'Morning news', category: NEWS, cefrLevel: 'B1', tags: ['news'] }),
    libraryItem(2, { title: 'Airport talk' }),
  );
  backend.learners.anna = learner(true, [ownReady(VIDEO_ID, 'Small talk')]);
  backend.learners.binh = learner(false, [ownReady(VIDEO_ID, 'Small talk')]);

  // Anna: own lessons on "File của tôi", library lessons on the "Thư viện" tab.
  const anna = await openLearner(browser, backend, 'anna');
  await anna.page.goto('/videos');
  await expect(row(anna.page, 'Small talk')).toBeVisible();
  await expect(row(anna.page, 'Morning news')).toHaveCount(0);
  expect(lastQuery(anna.who)).toBe('origin=mine');
  await tab(anna.page, 'Thư viện').click();
  await anna.page.getByRole('link', { name: /Chưa phân loại/ }).click();
  await expect(row(anna.page, 'Airport talk')).toBeVisible();
  await expect(row(anna.page, 'Small talk')).toHaveCount(0);
  // A library lesson cannot be cancelled or deleted by a learner.
  await expect(row(anna.page, 'Airport talk').getByRole('button')).toHaveCount(0);
  await anna.context.close();

  // Binh: only the own lesson, no library tab, no library filters, no suggest action.
  const binh = await openLearner(browser, backend, 'binh');
  await binh.page.goto('/videos');
  await expect(row(binh.page, 'Small talk')).toBeVisible();
  await expect(row(binh.page, 'Morning news')).toHaveCount(0);
  await expect(tab(binh.page, 'Thư viện')).toHaveCount(0);
  expect(binh.who.filterRequests).toBe(0);

  // The direct address of a library lesson shows "not found" (spec US1 scenario 2).
  await binh.page.goto(`/videos/${LIB(1)}`);
  await expect(binh.page.getByRole('alert')).toHaveText('Không tìm thấy bài học này.');

  // The own lesson opens, without "Suggest to library" (no library access).
  await binh.page.goto(`/videos/${VIDEO_ID}`);
  await expect(binh.page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(binh.page.getByRole('button', { name: 'Đề xuất vào thư viện' })).toHaveCount(0);
  await binh.context.close();
});

test('the daily quota refuses a second lesson; cancelling a waiting lesson gives the slot back', async ({
  browser,
}) => {
  const backend = new LibraryBackend();
  backend.learners.anna = learner(false);
  const { context, page, who } = await openLearner(browser, backend, 'anna');
  await page.goto('/videos');
  const openAdd = () => page.getByRole('button', { name: 'Thêm bài học' }).click();
  await openAdd();
  const quotaLine = page.getByTestId('quota-line');
  await expect(quotaLine).toHaveText('Bài mới hôm nay: 0/1 · Video dài tối đa 30 phút.');
  const link = page.getByRole('textbox', { name: 'Link YouTube' });
  const add = page.getByRole('button', { name: 'Thêm video' });

  // First lesson: accepted, waiting with its queue position (FR-028).
  await link.fill('https://www.youtube.com/watch?v=aaaaaaaaaaa');
  await add.click();
  await expect(page.getByRole('status')).toHaveText(
    'Đã thêm video. Video sẽ được xử lý ở lần chạy tiếp theo của worker.',
  );
  const first = row(page, 'aaaaaaaaaaa');
  await expect(first.getByTestId('lesson-progress')).toHaveText('Đang chờ: còn 2 bài trước bài của bạn.');
  await expect(first).toContainText('Đang chờ');
  await openAdd();
  await expect(quotaLine).toContainText('Bài mới hôm nay: 1/1');

  // Second lesson the same day: refused with the quota message, nothing queued.
  await link.fill('https://www.youtube.com/watch?v=bbbbbbbbbbb');
  await add.click();
  await expect(page.getByRole('alert')).toHaveText(
    'Bạn chỉ thêm được 1 bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam).',
  );
  expect(who.videos.map((v) => v.youtubeId)).toEqual(['aaaaaaaaaaa']);
  await expect(row(page, 'bbbbbbbbbbb')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Cancel the waiting lesson: confirm, it is gone and the quota slot is back.
  await first.getByRole('button', { name: 'Hủy bài: aaaaaaaaaaa' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Hủy bài này? Bạn có thể thêm bài khác trong hôm nay.');
  await dialog.getByRole('button', { name: 'Hủy bài', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, 'aaaaaaaaaaa')).toHaveCount(0);
  await openAdd();
  await expect(quotaLine).toContainText('Bài mới hôm nay: 0/1');
  expect(who.usedToday).toBe(0);

  // The learner can add another lesson at once.
  await link.fill('https://www.youtube.com/watch?v=bbbbbbbbbbb');
  await add.click();
  await expect(row(page, 'bbbbbbbbbbb').getByTestId('lesson-progress')).toBeVisible();
  expect(who.usedToday).toBe(1);
  await context.close();
});

test('the admin adds a YouTube link and sets category, level and tags; the learner sees them', async ({
  browser,
}) => {
  const backend = new LibraryBackend();
  backend.library.push(libraryItem(1, { title: 'City life', category: TRAVEL, tags: ['daily life'] }));
  backend.learners.anna = learner(true);

  const admin = await openAdmin(browser, backend);
  await admin.page.goto('/admin/library');
  await expect(admin.page.getByRole('heading', { name: 'Thư viện bài học' })).toBeVisible();
  await admin.page.getByRole('textbox', { name: 'Link YouTube' }).fill('https://www.youtube.com/watch?v=ccccccccccc');
  await admin.page.getByRole('button', { name: 'Thêm vào thư viện' }).click();
  await expect(admin.page.getByRole('status')).toHaveText(
    'Đã thêm vào thư viện. Video sẽ được xử lý ở lần chạy tiếp theo của worker.',
  );
  expect(backend.libraryAdds).toEqual([{ url: 'https://www.youtube.com/watch?v=ccccccccccc' }]);
  const queued = admin.page.getByRole('row', { name: /Bài học/ });
  await expect(queued).toContainText('Đang chờ');
  await expect(queued).toContainText('Chưa phân loại');

  // The worker prepares it with a suggested level; the admin opens it.
  backend.prepared(LIB(2), { title: 'Weather report', durationS: 245, levelEstimate: estimate('B1') });
  await admin.page.reload();
  await admin.page.getByRole('link', { name: 'Weather report' }).click();
  await expect(admin.page.getByRole('heading', { level: 1, name: 'Weather report' })).toBeVisible();
  await expect(admin.page.getByRole('heading', { name: 'Trình độ gợi ý: B1' })).toBeVisible();

  // Category, the suggested level and tags are set in the editor's Info tab (spec 005 T068–T070).
  await admin.page.getByRole('link', { name: /^Sửa bài học/ }).click();
  await expect(admin.page).toHaveURL(`/admin/library/${LIB(2)}/edit?section=info`);
  await admin.page.getByLabel('Chủ đề', { exact: true }).selectOption({ label: 'Tin tức' });
  await admin.page.getByRole('button', { name: 'Dùng trình độ này' }).click();
  await expect(admin.page.getByLabel('Trình độ (CEFR)')).toHaveValue('B1');
  const tagInput = admin.page.getByLabel('Thẻ', { exact: true });
  await tagInput.fill('  Weather ');
  await tagInput.press('Enter');
  await tagInput.fill('daily life');
  await admin.page.getByRole('button', { name: 'Thêm thẻ' }).click();
  await expect(admin.page.getByRole('list', { name: 'Thẻ của bài' })).toContainText('weather');
  await admin.page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(admin.page.getByRole('status')).toHaveText('Đã lưu.');
  expect(backend.infoPuts).toEqual([
    { baseUpdatedAt: null, title: 'Weather report', categoryId: NEWS.id, cefrLevel: 'B1', tags: ['weather', 'daily life'] },
  ]);
  await admin.page.getByRole('link', { name: '← Về bài học' }).click();
  await expect(admin.page.locator('dl')).toContainText('Tin tức');
  await admin.page.getByRole('link', { name: '← Thư viện' }).click();
  await expect(admin.page.getByRole('row', { name: /Weather report/ })).toContainText('Tin tức');
  await admin.context.close();

  // The learner with access finds the new lesson by its category, level and tag.
  const anna = await openLearner(browser, backend, 'anna');
  await anna.page.goto('/library');
  await anna.page.getByRole('link', { name: /Tin tức/ }).click();
  await anna.page.getByLabel('Trình độ', { exact: true }).selectOption('B1');
  await anna.page.getByRole('button', { name: 'weather', exact: true }).click();
  await expect(row(anna.page, 'Weather report')).toBeVisible();
  await anna.context.close();
});

test('the filters of a category combine level and tags', async ({ browser }) => {
  const backend = new LibraryBackend();
  backend.library.push(
    libraryItem(1, { title: 'Morning news', category: NEWS, cefrLevel: 'B1', tags: ['news', 'daily life'] }),
    libraryItem(2, { title: 'Evening news', category: NEWS, cefrLevel: 'B2', tags: ['news'] }),
    libraryItem(3, { title: 'Airport talk', category: TRAVEL, cefrLevel: 'A2', tags: ['daily life'] }),
  );
  backend.learners.anna = learner(true);
  const { context, page, who } = await openLearner(browser, backend, 'anna');
  await page.goto(`/library/${NEWS.id}`);
  const filters = page.getByRole('group', { name: 'Lọc bài thư viện' });
  await expect(row(page, 'Morning news')).toBeVisible();
  await expect(row(page, 'Evening news')).toBeVisible();
  await expect(row(page, 'Airport talk')).toHaveCount(0);
  expect(lastQuery(who)).toBe(`origin=library&categoryId=${NEWS.id}`);

  await filters.getByLabel('Trình độ', { exact: true }).selectOption('B1');
  await expect(row(page, 'Evening news')).toHaveCount(0);
  await filters.getByRole('button', { name: 'daily life' }).click();
  await expect.poll(() => lastQuery(who)).toBe(
    `origin=library&categoryId=${NEWS.id}&level=B1&tag=daily+life`,
  );
  await expect(row(page, 'Morning news')).toBeVisible();

  // A2 is used in the library, but not in this category.
  await filters.getByLabel('Trình độ', { exact: true }).selectOption('A2');
  await expect(page.getByText('Không có bài nào khớp bộ lọc.')).toBeVisible();
  await filters.getByRole('button', { name: 'Bỏ lọc' }).click();
  await expect(row(page, 'Evening news')).toBeVisible();
  await context.close();
});

test('a learner suggests an own lesson and the admin approves it into the library', async ({ browser }) => {
  const backend = new LibraryBackend();
  backend.learners.anna = learner(true, [ownReady(VIDEO_ID, 'Small talk')]);

  // The learner suggests the own ready lesson from the lesson page.
  const anna = await openLearner(browser, backend, 'anna');
  await anna.page.goto(`/videos/${VIDEO_ID}`);
  await expect(anna.page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await anna.page.getByRole('button', { name: 'Đề xuất vào thư viện' }).click();
  await expect(anna.page.getByTestId('suggestion-status')).toHaveText('Đã đề xuất');

  // The admin sees it in "Suggestions", reviews the sentences and approves with metadata.
  const admin = await openAdmin(browser, backend);
  await admin.page.goto('/admin/suggestions');
  await expect(admin.page.getByText('Đang chờ duyệt: 1')).toBeVisible();
  const suggestionRow = admin.page.getByRole('row', { name: /Small talk/ });
  await expect(suggestionRow).toContainText('an***@example.com');
  await expect(suggestionRow).toContainText('A2');
  await suggestionRow.getByRole('link', { name: 'Small talk' }).click();
  await expect(admin.page.getByRole('heading', { level: 1, name: 'Small talk' })).toBeVisible();
  await expect(admin.page.getByRole('list', { name: 'Các câu trong bài' })).toContainText(
    'She sells sea shells.',
  );
  await admin.page.getByLabel('Chủ đề', { exact: true }).selectOption({ label: 'Du lịch' });
  await admin.page.getByRole('button', { name: 'Dùng trình độ này' }).click();
  const tagInput = admin.page.getByLabel('Thẻ (tối đa 10)');
  await tagInput.fill('Small Talk');
  await admin.page.getByRole('button', { name: 'Thêm thẻ' }).click();
  await admin.page.getByRole('button', { name: 'Duyệt vào thư viện' }).click();
  await expect(admin.page.getByRole('status')).toContainText('Đã thêm vào thư viện.');
  expect(backend.approvals).toEqual([{ categoryId: TRAVEL.id, cefrLevel: 'A2', tags: ['small talk'] }]);

  // The link opens the new library lesson with the chosen metadata.
  await admin.page.getByRole('link', { name: 'Mở bài trong thư viện' }).click();
  const facts = admin.page.locator('dl');
  await expect(facts).toContainText('Du lịch');
  await expect(facts).toContainText('A2');
  await expect(facts).toContainText('small talk');
  await admin.context.close();

  // The own lesson stays; the library copy is in its category.
  await anna.page.goto('/videos');
  await expect(row(anna.page, 'Small talk')).toBeVisible();
  await anna.page.goto(`/library/${TRAVEL.id}`);
  await expect(row(anna.page, 'Small talk')).toBeVisible();
  await anna.context.close();
});

test('@fast-20261214-203557 a learner browses library categories and chooses an audio lesson', async ({
  browser,
}) => {
  const backend = new LibraryBackend();
  backend.library.push(
    libraryItem(1, { title: 'Morning news', category: NEWS, cefrLevel: 'B1', tags: ['news'] }),
    libraryItem(2, { title: 'Radio weather', source: 'audio', category: NEWS, durationS: 95 }),
    libraryItem(3, { title: 'Airport talk' }),
    libraryItem(4, { title: 'Still preparing', category: TRAVEL, status: 'processing' }),
  );
  backend.learners.anna = learner(true);
  backend.learners.binh = learner(false);

  const anna = await openLearner(browser, backend, 'anna');
  await anna.page.goto('/videos');
  await anna.page.getByRole('navigation').getByRole('link', { name: /Luyện nghe/ }).click();
  await expect(anna.page).toHaveURL(/\/library$/);
  const categories = anna.page.getByRole('list', { name: 'Chủ đề' });
  // Travel has only a lesson that is not ready: hidden. Lessons without a category come last.
  await expect(categories.getByRole('link')).toHaveText(['Tin tức2 bài', 'Chưa phân loại1 bài']);

  await categories.getByRole('link', { name: /Tin tức/ }).click();
  await expect(anna.page.getByRole('heading', { name: 'Tin tức' })).toBeVisible();
  await expect(row(anna.page, 'Morning news')).toBeVisible();
  const radio = row(anna.page, 'Radio weather');
  await expect(radio.getByRole('img', { name: 'Audio' })).toBeVisible();
  expect(lastQuery(anna.who)).toBe(`origin=library&categoryId=${NEWS.id}`);
  await radio.getByRole('link', { name: 'Audio Radio weather' }).click();
  await expect(anna.page).toHaveURL(new RegExp(`/videos/${LIB(2)}$`));
  await anna.context.close();

  // Binh has no library access: no nav item, and the page says the library is not open.
  const binh = await openLearner(browser, backend, 'binh');
  await binh.page.goto('/videos');
  await expect(binh.page.getByRole('button', { name: 'Thêm bài học' })).toBeVisible();
  await expect(binh.page.getByRole('navigation').getByRole('link', { name: /Thư viện/ })).toHaveCount(0);
  await binh.page.goto('/library');
  await expect(binh.page.getByText('Thư viện chưa mở cho tài khoản của bạn.')).toBeVisible();
  await binh.context.close();
});

test('@fast-20261216-212457 the admin sets one category for a video and an audio file', async ({ browser }) => {
  const backend = new LibraryBackend();
  backend.library.push(
    libraryItem(1, { title: 'City life', cefrLevel: 'B1' }),
    libraryItem(2, { title: 'Episode 12', source: 'audio', origin: 'folder_import' }),
    libraryItem(3, { title: 'Weather report' }),
  );
  const admin = await openAdmin(browser, backend);
  await admin.page.goto('/admin/library');
  await admin.page.getByRole('checkbox', { name: 'Chọn City life' }).check();
  await admin.page.getByRole('checkbox', { name: 'Chọn Episode 12' }).check();
  await admin.page.getByLabel('Chủ đề cho các bài đã chọn').selectOption({ label: 'Tin tức' });
  await admin.page.getByRole('button', { name: 'Đặt chủ đề cho 2 bài' }).click();
  await expect(admin.page.getByRole('status')).toHaveText('Đã đặt chủ đề “Tin tức” cho 2 bài.');
  await expect(admin.page.getByRole('row', { name: /City life/ })).toContainText('Tin tức');
  await expect(admin.page.getByRole('row', { name: /City life/ })).toContainText('B1');
  await expect(admin.page.getByRole('row', { name: /Episode 12/ })).toContainText('Tin tức');
  await expect(admin.page.getByRole('row', { name: /Weather report/ })).toContainText('Chưa phân loại');
  await admin.context.close();
});

test('@fast-20261217-223000 "Luyện nghe": tabs, at most 4 tiles in a row, add in a modal', async ({ browser }) => {
  const backend = new LibraryBackend();
  for (let n = 1; n <= 5; n += 1) {
    backend.library.push(libraryItem(n, { title: `Talk ${n}`, source: n === 2 ? 'audio' : 'youtube' }));
  }
  backend.learners.anna = learner(true, [ownReady(VIDEO_ID, 'Small talk')]);
  const { context, page } = await openLearner(browser, backend, 'anna');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/videos');
  await page.getByRole('navigation').getByRole('link', { name: /Luyện nghe/ }).click();
  await page.getByRole('link', { name: /Chưa phân loại/ }).click();

  // 5 tiles on a wide screen: 4 in the first row, 1 in the second.
  const tiles = page.getByRole('list', { name: 'Bài học' }).getByRole('listitem');
  await expect(tiles).toHaveCount(5);
  const tops = await tiles.evaluateAll((all) => all.map((li) => Math.round(li.getBoundingClientRect().top)));
  expect(tops.filter((top) => top === tops[0])).toHaveLength(4);

  // The lesson page goes back to the same category.
  await page.getByRole('link', { name: 'Audio Talk 2' }).click();
  await expect(page).toHaveURL(new RegExp(`/videos/${LIB(2)}$`));
  await page.goBack();
  await expect(tiles).toHaveCount(5);

  // "File của tôi": own lessons only; the add form is a modal that gives the focus back.
  await tab(page, 'File của tôi').click();
  await expect(tiles).toHaveCount(1);
  await expect(tiles.getByRole('link', { name: 'Small talk', exact: true })).toBeVisible();
  const open = page.getByRole('button', { name: 'Thêm bài học' });
  await open.click();
  await expect(page.getByRole('dialog', { name: 'Thêm bài học' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(open).toBeFocused();
  await context.close();
});
