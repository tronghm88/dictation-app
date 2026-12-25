// Fast change 20261225-074000: Google sign-in and one sign-in page. The backend is an in-memory
// fake (route interception) and Google's script is replaced by a stub, so nothing leaves the
// machine.
import { expect, test, type BrowserContext, type Route } from '@playwright/test';

const ok = (route: Route, status: number, body?: unknown) =>
  body === undefined
    ? route.fulfill({ status })
    : route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const problem = (route: Route, status: number, code: string) =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type: `urn:dictation:problem:${code}`, title: code, status, code }),
  });

/** The stub button hands the context's `credential` to the page, like a finished Google popup. */
const gsiStub = (credential: string) => `
  window.google = { accounts: { id: {
    initialize(config) { this.callback = config.callback; },
    renderButton(parent) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Đăng nhập bằng Google';
      button.onclick = () => this.callback({ credential: '${credential}' });
      parent.replaceChildren(button);
    },
  } } };`;

async function prepare(context: BrowserContext, credential: 'new-learner' | 'admin') {
  const state = { signedIn: false, adminSession: false, known: credential === 'admin' };
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await context.route('https://accounts.google.com/gsi/client*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: gsiStub(credential) }),
  );
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api/, '');
      const body = req.postData() ? (JSON.parse(req.postData()!) as Record<string, unknown>) : {};
      const admin = credential === 'admin';
      const token = { accessToken: 'learner-token', expiresIn: 900 };

      if (path === '/meta')
        return ok(route, 200, { signupEnabled: true, sharedWorkerEnabled: true, googleClientId: 'e2e-client' });
      if (path === '/auth/refresh')
        return state.signedIn ? ok(route, 200, token) : problem(route, 401, 'invalid_refresh_token');
      if (path === '/auth/google') {
        if (!state.known && body.acceptDataNote !== true) return problem(route, 409, 'data_note_required');
        state.known = true;
        state.signedIn = true;
        state.adminSession = admin;
        return ok(route, 200, token);
      }
      if (path === '/auth/logout') {
        state.signedIn = false;
        return ok(route, 204);
      }
      if (path === '/admin/logout') {
        state.adminSession = false;
        return ok(route, 204);
      }
      if (path === '/me/role') return ok(route, 200, { isModerator: false, isAdmin: admin });
      if (path === '/videos' || path === '/devices') return ok(route, 200, []);
      if (path === '/admin/session')
        return state.adminSession
          ? ok(route, 200, { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 })
          : problem(route, 401, 'admin_session_required');
      if (path === '/admin/dashboard/warnings' && state.adminSession) return ok(route, 200, { items: [] });
      return problem(route, 404, 'not_found');
    },
  );
  return state;
}

test('@fast-20261225-074000 a new Google user accepts the data note and is in at once', async ({ context, page }) => {
  await prepare(context, 'new-learner');
  await page.goto('/login');
  await page.getByRole('button', { name: 'Đăng nhập bằng Google' }).click();
  const next = page.getByRole('button', { name: 'Tiếp tục' });
  await expect(next).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Tôi đã hiểu và đồng ý.' }).check();
  await next.click();

  await expect(page).toHaveURL(/\/videos$/);
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Quản trị' })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/videos$/);
});

test('@fast-20261225-074000 the admin signs in once, opens the dashboard and signs out', async ({ context, page }) => {
  const state = await prepare(context, 'admin');
  await page.goto('/login');
  await page.getByRole('button', { name: 'Đăng nhập bằng Google' }).click();
  await expect(page).toHaveURL(/\/videos$/);

  await page.getByRole('banner').getByRole('link', { name: 'Quản trị' }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await page.getByRole('link', { name: 'Về trang học' }).click();
  await expect(page).toHaveURL(/\/videos$/);

  // the admin session ended (30 minutes idle): the same page asks to sign in again
  state.adminSession = false;
  await page.getByRole('banner').getByRole('link', { name: 'Quản trị' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'Đăng nhập bằng Google' }).click();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);

  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(state.adminSession).toBe(false);
  expect(state.signedIn).toBe(false);
});
