// Fast change 20261225-073446 end to end: the admin signs in, opens "Hàng đợi xử lý" from the
// menu and sees the job being processed, the queue in order and today's count; the page refreshes
// by itself. The backend is an in-memory fake (route interception), like the other e2e specs.
import { expect, test } from '@playwright/test';
import type { Route } from '@playwright/test';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const TIMEZONE = 'Asia/Ho_Chi_Minh';

const problem = (route: Route, status: number, code: string) =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type: `urn:dictation:problem:${code}`, title: code, status, code }),
  });
const ok = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const job = (id: string, over: Record<string, unknown>) => ({
  id: `aaaaaaaa-0000-4000-8000-0000000000${id}`,
  type: 'create_quiz',
  owner: 'library',
  title: 'Coffee and climate',
  stage: null,
  attempts: 0,
  playlist: false,
  deviceName: null,
  createdAt: '2026-12-25T00:00:00.000Z',
  lockedAt: null,
  ...over,
});

test('the admin sees the job being processed and the queue in order @fast-20261225-073446', async ({ browser }) => {
  let signedIn = false;
  let queueCalls = 0;
  const context = await browser.newContext({ timezoneId: TIMEZONE });
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route(
    (url) => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/admin/'),
    (route) => {
      // the one sign-in page (fast 20261225-074000): the admin password starts the admin session
      if (!route.request().url().endsWith('/api/auth/login')) return problem(route, 401, 'unauthorized');
      signedIn = true;
      return ok(route, { accessToken: 'learner-token', expiresIn: 900 });
    },
  );
  await context.route(
    (url) => url.pathname.startsWith('/api/admin/'),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api\/admin/, '');
      if (request.method() === 'GET' && path === '/session')
        return signedIn ? ok(route, SESSION) : problem(route, 401, 'admin_session_required');
      if (!signedIn) return problem(route, 401, 'admin_session_required');
      if (path === '/reports/count') return ok(route, { open: 0, byVideo: {} });
      if (path === '/dashboard/warnings') return ok(route, { items: [] });
      if (path === '/jobs') {
        queueCalls += 1;
        return ok(route, {
          processing: [
            job('10', { stage: 'writing_quiz', attempts: 1, deviceName: 'Mac mini', lockedAt: '2026-12-25T00:40:00.000Z' }),
          ],
          queued: [
            job('11', { title: 'Weather report' }),
            job('12', { type: 'list_youtube_source', title: 'Morning news' }),
          ],
          queuedTotal: 2,
          today: { claimed: 18, cap: 50 },
        });
      }
      return problem(route, 404, 'not_found');
    },
  );
  const page = await context.newPage();
  await page.clock.install();

  await page.goto('/admin');
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Mật khẩu').fill('admin password 1');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL('/admin/dashboard');

  await page.getByRole('navigation', { name: 'Quản trị' }).getByRole('link', { name: 'Hàng đợi xử lý' }).click();
  await expect(page).toHaveURL('/admin/jobs');
  await expect(page.getByRole('heading', { level: 1, name: 'Hàng đợi xử lý' })).toBeVisible();
  await expect(page.getByText('Hôm nay: 18 / 50 job')).toBeVisible();

  const running = page.getByRole('table', { name: 'Đang xử lý' });
  await expect(running.getByRole('row').nth(1)).toContainText('Mac mini');
  await expect(running.getByRole('row').nth(1)).toContainText('07:40');

  await expect(page.getByText('2 job đang chờ')).toBeVisible();
  const queue = page.getByRole('table', { name: 'Đang chờ' });
  await expect(queue.getByRole('row').nth(1)).toContainText('Weather report');
  await expect(queue.getByRole('row').nth(2)).toContainText('Đọc danh sách YouTube');

  // refreshes by itself every 30 seconds
  const before = queueCalls;
  await page.clock.runFor(31_000);
  await expect.poll(() => queueCalls).toBeGreaterThan(before);

  await context.close();
});
