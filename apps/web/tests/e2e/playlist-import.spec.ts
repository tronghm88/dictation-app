// Spec 006 US3 end to end (T079): the admin signs in to the Dashboard, reads a playlist into an
// import with a category, confirms it, pauses and resumes it, and sees the YouTube cool-down and
// the import failures on the Dashboard. A moderator has no link to the import pages.
// The backend is an in-memory fake (route interception), like the other e2e specs: the worker's
// part (listing the playlist, the cool-down, failed items) is done by changing the fake's state.
import { expect, test } from '@playwright/test';
import type { Browser, Page, Route } from '@playwright/test';
import { EditorBackend, openUser, sentence, spreadWords } from './editorSupport';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const CATEGORY = { id: 'bbbbbbbb-0000-4000-8000-000000000001', name: 'Tin tức' };
const IMPORT_ID = 'cccccccc-0000-4000-8000-000000000001';
const PLAYLIST_URL = 'https://www.youtube.com/playlist?list=PLabcdefghijk';
/** The admin's browser runs in Vietnam time, so the expected "dd/MM HH:mm" text is fixed. */
const TIMEZONE = 'Asia/Ho_Chi_Minh';

type ImportState = 'listing' | 'awaiting_confirmation' | 'queued' | 'running' | 'paused' | 'cancelled';
type ItemState = 'waiting' | 'processing' | 'ready' | 'failed' | 'left_out';

interface Item {
  position: number;
  youtubeId: string;
  title: string;
  durationS: number;
  state: ItemState;
  reasonCode: string | null;
  reason: string | null;
  videoId: string | null;
}

type Warning =
  | { kind: 'worker_offline'; lastSeenAt: string | null }
  | { kind: 'youtube_cooldown'; until: string }
  | { kind: 'import_failures'; importId: string; title: string | null; failed: number };

const problem = (route: Route, status: number, code: string, extra: object = {}) =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type: `urn:dictation:problem:${code}`, title: code, status, code, ...extra }),
  });
const ok = (route: Route, status: number, body?: unknown) =>
  body === undefined
    ? route.fulfill({ status })
    : route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** One admin api with one import (contracts/admin-api.md shapes). */
class ImportBackend {
  signedIn = false;
  state: ImportState | null = null;
  title: string | null = null;
  items: Item[] = [];
  warnings: Warning[] = [];
  /** Bodies of `POST /admin/playlist-imports` and the actions, in order. */
  creates: Record<string, unknown>[] = [];
  actions: string[] = [];

  /** The worker read the playlist: 12 found, 2 already in the library, 10 to add. */
  finishListing() {
    this.state = 'awaiting_confirmation';
    this.title = 'Tin tức buổi sáng';
    this.items = Array.from({ length: 12 }, (_, i) => ({
      position: i + 1,
      youtubeId: `vid${String(i + 1).padStart(8, '0')}`,
      title: `Bản tin ${i + 1}`,
      durationS: 300,
      state: i < 2 ? 'left_out' : 'waiting',
      reasonCode: i < 2 ? 'already_in_library' : null,
      reason: null,
      videoId: null,
    }));
  }

  private count(state: ItemState) {
    return this.items.filter((i) => i.state === state).length;
  }

  dto() {
    const leftOut = this.count('left_out');
    const confirmed = this.state !== 'listing' && this.state !== 'awaiting_confirmation';
    return {
      id: IMPORT_ID,
      sourceKind: 'playlist',
      sourceUrl: PLAYLIST_URL,
      title: this.title,
      category: CATEGORY,
      state: this.state,
      listError: null,
      counts: {
        found: this.items.length,
        toAdd: this.items.length - leftOut,
        waiting: this.count('waiting'),
        processing: this.count('processing'),
        ready: this.count('ready'),
        failed: this.count('failed'),
        leftOut,
        dropped: 0,
      },
      leftOutByReason: leftOut > 0 ? { already_in_library: leftOut } : {},
      truncated: false,
      queuePosition: this.state === 'queued' ? 1 : null,
      // 10 videos at 5 a day: two days
      expectedStart: this.state === 'listing' ? null : '2026-12-24',
      expectedEnd: this.state === 'listing' ? null : '2026-12-25',
      createdAt: '2026-12-23T08:00:00.000Z',
      confirmedAt: confirmed ? '2026-12-23T08:10:00.000Z' : null,
      finishedAt: null,
      hasUnseenFailures: false,
    };
  }

  async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/admin/, '');
    const method = request.method();
    const body = (request.postData() ? JSON.parse(request.postData() ?? '{}') : {}) as Record<
      string,
      unknown
    >;

    if (method === 'GET' && path === '/session')
      return this.signedIn ? ok(route, 200, SESSION) : problem(route, 401, 'admin_session_required');
    if (!this.signedIn) return problem(route, 401, 'admin_session_required');

    if (method === 'GET' && path === '/reports/count') return ok(route, 200, { open: 0, byVideo: {} });
    if (method === 'GET' && path === '/dashboard/warnings') return ok(route, 200, { items: this.warnings });
    if (method === 'GET' && path === '/categories')
      return ok(route, 200, { items: [{ ...CATEGORY, position: 0, lessonCount: 0 }] });
    if (method === 'GET' && path === '/playlist-imports')
      return ok(route, 200, {
        items: this.state ? [this.dto()] : [],
        playlistDailyBudget: 5,
        playlistUsedToday: 0,
      });
    if (method === 'POST' && path === '/playlist-imports') {
      this.creates.push(body);
      if (!/youtube\.com\/(playlist\?list=|@)/.test(String(body.url)))
        return problem(route, 422, 'not_a_list');
      if (this.state && this.state !== 'cancelled')
        return problem(route, 409, 'import_already_active', { importId: IMPORT_ID });
      if (body.categoryId !== CATEGORY.id) return problem(route, 404, 'category_not_found');
      this.state = 'listing';
      return ok(route, 201, this.dto());
    }
    if (path.startsWith(`/playlist-imports/${IMPORT_ID}`)) {
      if (!this.state) return problem(route, 404, 'import_not_found');
      const rest = path.slice(`/playlist-imports/${IMPORT_ID}`.length);
      if (method === 'GET' && rest === '') {
        const state = url.searchParams.get('state');
        const page = Number(url.searchParams.get('page') ?? '1');
        const listed = this.items.filter((i) => !state || i.state === state);
        return ok(route, 200, {
          import: this.dto(),
          items: listed.slice((page - 1) * 50, page * 50),
          total: listed.length,
        });
      }
      const allowed: Record<string, ImportState[]> = {
        '/confirm': ['awaiting_confirmation'],
        '/pause': ['queued', 'running'],
        '/resume': ['paused'],
        '/cancel': ['queued', 'running', 'paused'],
      };
      const next: Record<string, ImportState> = {
        '/confirm': 'running',
        '/pause': 'paused',
        '/resume': 'running',
        '/cancel': 'cancelled',
      };
      if (method === 'POST' && allowed[rest]) {
        if (!allowed[rest].includes(this.state))
          return problem(route, 409, 'invalid_state', { state: this.state });
        this.actions.push(rest.slice(1));
        this.state = next[rest]!;
        return ok(route, 200, this.dto());
      }
      if (method === 'POST' && rest === '/failures-seen') return ok(route, 204);
    }
    return problem(route, 404, 'not_found');
  }
}

async function openAdmin(browser: Browser, backend: ImportBackend) {
  const context = await browser.newContext({ timezoneId: TIMEZONE });
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route(
    (url) => url.pathname.startsWith('/api/admin/'),
    (route) => backend.handle(route),
  );
  // The learner api is used only by the one sign-in page (fast 20261225-074000): the admin
  // password there starts the admin session. Everything else answers "signed out".
  await context.route(
    (url) => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/admin/'),
    (route) => {
      if (!route.request().url().endsWith('/api/auth/login')) return problem(route, 401, 'unauthorized');
      backend.signedIn = true;
      return ok(route, 200, { accessToken: 'learner-token', expiresIn: 900 });
    },
  );
  const page = await context.newPage();
  return { context, page };
}

const adminNav = (page: Page) => page.getByRole('navigation', { name: 'Quản trị' });

test('the admin imports a playlist with a category, confirms, pauses and resumes it; the Dashboard shows the warnings', async ({
  browser,
}) => {
  const backend = new ImportBackend();
  const { context, page } = await openAdmin(browser, backend);

  // Sign in → the Dashboard, with no warnings.
  await page.goto('/admin');
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Mật khẩu').fill('admin password 1');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL('/admin/dashboard');
  await expect(page.getByRole('heading', { level: 1, name: 'Tổng quan' })).toBeVisible();
  await expect(page.getByText('Không có cảnh báo.')).toBeVisible();
  await expect(adminNav(page).getByRole('link').first()).toHaveText('Tổng quan');

  // "Nhập từ YouTube": a category is required.
  await adminNav(page).getByRole('link', { name: 'Nhập từ YouTube' }).click();
  await expect(page).toHaveURL('/admin/imports');
  await expect(page.getByRole('heading', { level: 1, name: 'Nhập từ YouTube' })).toBeVisible();
  await expect(
    page.getByText('Mỗi ngày nhập tối đa 5 video từ playlist (hôm nay đã dùng 0). Đổi trên server.'),
  ).toBeVisible();
  await page.getByLabel('Link playlist hoặc kênh YouTube').fill(PLAYLIST_URL);
  await page.getByRole('button', { name: 'Đọc danh sách' }).click();
  await expect(page.getByRole('alert')).toHaveText('Chọn chủ đề cho import này.');
  expect(backend.creates).toHaveLength(0);

  // With a category → the import page, while the worker reads the list.
  await page.getByLabel('Chủ đề (bắt buộc)').selectOption({ label: 'Tin tức' });
  await page.getByRole('button', { name: 'Đọc danh sách' }).click();
  await expect(page).toHaveURL(`/admin/imports/${IMPORT_ID}`);
  expect(backend.creates).toEqual([{ url: PLAYLIST_URL, categoryId: CATEGORY.id }]);
  await expect(page.getByText('Đang đọc danh sách')).toBeVisible();

  // The worker returns the list: the confirm step.
  backend.finishListing();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Tin tức buổi sáng' })).toBeVisible();
  await expect(
    page.getByText('Tìm thấy 12 video. Sẽ thêm 10, bỏ qua 2. Dự kiến 2 ngày (xong khoảng 25/12/2026).'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Đã có trong thư viện');
  await page.getByRole('button', { name: 'Bắt đầu nhập' }).click();
  await expect(page.getByText('Đang nhập', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bắt đầu nhập' })).toHaveCount(0);

  // Pause and resume.
  await page.getByRole('button', { name: 'Tạm dừng' }).click();
  await expect(page.getByText('Tạm dừng', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByText('Đang nhập', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tạm dừng' })).toBeVisible();
  expect(backend.actions).toEqual(['confirm', 'pause', 'resume']);

  // The list shows it running.
  await adminNav(page).getByRole('link', { name: 'Nhập từ YouTube' }).click();
  const row = page.getByRole('row', { name: /Tin tức buổi sáng/ });
  await expect(row).toContainText('Đang nhập');
  await expect(row).toContainText('25/12/2026');

  // The worker hits a YouTube limit and two items fail: the Dashboard shows both warnings.
  backend.warnings = [
    { kind: 'youtube_cooldown', until: '2026-12-24T07:30:00.000Z' },
    { kind: 'import_failures', importId: IMPORT_ID, title: 'Tin tức buổi sáng', failed: 2 },
  ];
  await adminNav(page).getByRole('link', { name: 'Tổng quan' }).click();
  const cooldown = page.locator('.alert-warning');
  await expect(cooldown).toHaveText(
    'YouTube đang tạm dừng trên máy worker đến 24/12 14:30 vì bị giới hạn truy cập. Các bài khác vẫn được xử lý.',
  );
  await expect(cooldown).toHaveAttribute('role', 'status');
  await expect(page.getByText('Không có cảnh báo.')).toHaveCount(0);
  const failures = page.getByRole('status').filter({ hasText: 'Import "Tin tức buổi sáng" có 2 video lỗi.' });
  await expect(failures).toHaveClass(/alert-error/);
  await failures.getByRole('link', { name: 'Xem import' }).click();
  await expect(page).toHaveURL(`/admin/imports/${IMPORT_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Tin tức buổi sáng' })).toBeVisible();
  await context.close();
});

test('a moderator has no link to the import pages and cannot open them', async ({ browser }) => {
  const backend = new EditorBackend([sentence(1, 1, 4, spreadWords('Good morning everyone.', 1, 4))]);
  const { context, page } = await openUser(browser, backend, true);
  // No admin session (the admin api answers 401), like the real api.
  await context.route(
    (url) => url.pathname.startsWith('/api/admin/'),
    (route) => problem(route, 401, 'admin_session_required'),
  );
  await page.goto('/videos');
  const nav = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await expect(nav.getByRole('link', { name: /^Báo lỗi bài học/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nhập từ YouTube' })).toHaveCount(0);

  // a signed-in learner who is not an admin is sent back to the lessons (fast 20261225-074000)
  await page.goto('/admin/imports');
  await expect(page).toHaveURL('/videos');
  await expect(page.getByRole('heading', { level: 1, name: 'Nhập từ YouTube' })).toHaveCount(0);
  await context.close();
});
