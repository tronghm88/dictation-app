// spec 003 end to end (T077): sign up → pending message → admin approves → learner signs in to an
// empty list → admin disables → the learner sees the disabled message. The backend is an
// in-memory fake (route interception) that follows contracts/public-api-delta.md and
// contracts/admin-api.md, so the test runs without the api.
import { expect, test, type BrowserContext, type Route } from '@playwright/test';

type Status = 'pending' | 'active' | 'disabled';
interface User {
  id: string;
  name: string;
  email: string;
  password: string;
  status: Status;
  createdAt: string;
  lastSignInAt: string | null;
}

class FakeAccounts {
  users: User[] = [];
  adminSession = false;
  /** the learner signed in with `learner-token` */
  signedIn: User | null = null;

  item = (u: User) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    status: u.status,
    createdAt: u.createdAt,
    lastSignInAt: u.lastSignInAt,
  });
}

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

async function prepare(context: BrowserContext, fake: FakeAccounts) {
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  // Only the api; Vite also serves source files under /src/api/.
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api/, '');
      const method = req.method();
      const body = req.postData() ? (JSON.parse(req.postData()!) as Record<string, unknown>) : {};

      if (method === 'GET' && path === '/meta')
        return ok(route, 200, { signupEnabled: true, sharedWorkerEnabled: true });
      if (method === 'POST' && path === '/auth/refresh') return problem(route, 401, 'invalid_refresh_token');
      if (method === 'POST' && path === '/auth/signup') {
        const email = String(body.email).trim().toLowerCase();
        if (!fake.users.some((u) => u.email === email)) {
          fake.users.push({
            id: `00000000-0000-4000-8000-00000000000${fake.users.length + 1}`,
            name: String(body.name).trim(),
            email,
            password: String(body.password),
            status: 'pending',
            createdAt: new Date().toISOString(),
            lastSignInAt: null,
          });
        }
        return ok(route, 202, { status: 'pending' });
      }
      if (method === 'POST' && path === '/auth/login') {
        // one sign-in page (fast 20261225-074000): the admin password starts both sessions
        if (body.email === 'admin@example.com' && body.password === 'admin password 1') {
          fake.adminSession = true;
          return ok(route, 200, { accessToken: 'learner-token', expiresIn: 900 });
        }
        const u = fake.users.find(
          (x) => x.email === String(body.email).toLowerCase() && x.password === body.password,
        );
        if (!u) return problem(route, 401, 'invalid_credentials');
        if (u.status !== 'active') return problem(route, 403, `account_${u.status}`);
        u.lastSignInAt = new Date().toISOString();
        fake.signedIn = u;
        return ok(route, 200, { accessToken: 'learner-token', expiresIn: 900 });
      }
      if (method === 'GET' && path === '/me/settings' && fake.signedIn)
        return ok(route, 200, {
          locale: 'vi',
          name: fake.signedIn.name,
          activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 },
        });
      if (method === 'GET' && path === '/videos') return ok(route, 200, []);
      if (method === 'GET' && path === '/devices') return ok(route, 200, []);

      // admin api: the cookie is simulated by a flag
      const session = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
      if (method === 'GET' && path === '/admin/session')
        return fake.adminSession ? ok(route, 200, session) : problem(route, 401, 'admin_session_required');
      if (!fake.adminSession && path.startsWith('/admin/'))
        return problem(route, 401, 'admin_session_required');
      if (method === 'GET' && path === '/admin/users') {
        // part of the email or the name, any case (fast 20261219-113633)
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        const items = fake.users
          .filter((u) => !q || u.email.includes(q) || u.name.toLowerCase().includes(q))
          .slice()
          .reverse()
          .map(fake.item);
        return ok(route, 200, {
          items,
          page: 1,
          pageSize: 50,
          total: items.length,
          pendingCount: fake.users.filter((u) => u.status === 'pending').length,
        });
      }
      const action = /^\/admin\/users\/([^/]+)\/(approve|disable)$/.exec(path);
      if (method === 'POST' && action) {
        const u = fake.users.find((x) => x.id === decodeURIComponent(action[1]!));
        if (!u) return problem(route, 404, 'not_found');
        const [from, to]: [Status, Status] =
          action[2] === 'approve' ? ['pending', 'active'] : ['active', 'disabled'];
        if (u.status !== from) return problem(route, 409, 'status_changed', { currentStatus: u.status });
        u.status = to;
        return ok(route, 200, fake.item(u));
      }
      return problem(route, 404, 'not_found');
    },
  );
}

test('sign up, approval, sign-in and disable', async ({ browser }) => {
  const fake = new FakeAccounts();
  const learnerCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  await prepare(learnerCtx, fake);
  await prepare(adminCtx, fake);
  const learner = await learnerCtx.newPage();
  const admin = await adminCtx.newPage();

  // 1. Sign up from the sign-in page link
  await learner.goto('/login');
  await learner.getByRole('link', { name: 'Tạo tài khoản' }).click();
  await expect(learner).toHaveURL(/\/signup$/);
  await expect(learner.getByRole('button', { name: 'Tạo tài khoản' })).toBeVisible();
  await learner.waitForLoadState('networkidle');
  await learner.getByLabel('Tên').fill('Anna');
  await learner.getByLabel('Email').fill('Anna@Example.com');
  await learner.getByLabel('Mật khẩu', { exact: true }).fill('learner password 1');
  await learner.getByLabel('Nhập lại mật khẩu').fill('learner password 1');
  await learner.getByRole('checkbox', { name: 'Tôi đã hiểu và đồng ý.' }).check();
  await learner.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(learner.getByRole('status')).toContainText('Tài khoản đang chờ quản trị viên duyệt');

  // 2. A pending account cannot sign in yet
  await learner.getByRole('link', { name: 'Đã có tài khoản? Đăng nhập' }).click();
  await learner.getByLabel('Email').fill('anna@example.com');
  await learner.getByLabel('Mật khẩu').fill('learner password 1');
  await learner.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(learner.getByRole('alert')).toHaveText('Tài khoản của bạn đang chờ duyệt.');

  // 3. The admin signs in on the one sign-in page and approves
  await admin.goto('/admin');
  await expect(admin).toHaveURL(/\/login$/);
  await admin.getByLabel('Email').fill('admin@example.com');
  await admin.getByLabel('Mật khẩu').fill('admin password 1');
  await admin.getByRole('button', { name: 'Đăng nhập' }).click();
  // spec 006: sign-in lands on the Dashboard page; the users page is one click away
  await expect(admin).toHaveURL(/\/admin\/dashboard$/);
  await admin.getByRole('navigation', { name: 'Quản trị' }).getByRole('link', { name: 'Người dùng' }).click();
  await expect(admin.getByRole('heading', { name: 'Quản lý người dùng' })).toBeVisible();
  await expect(admin.getByText('Đang chờ duyệt: 1')).toBeVisible();
  await admin.getByRole('button', { name: 'Duyệt anna@example.com' }).click();
  await expect(admin.getByRole('row', { name: /anna@example\.com/ })).toContainText('Đang hoạt động');

  // 4. The learner signs in and sees an empty lesson list
  await learner.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(learner).toHaveURL(/\/videos$/);
  await expect(learner.getByRole('heading', { name: 'Luyện tập', exact: true })).toBeVisible();

  // 5. The admin disables the account (with confirmation); row actions are in the row's menu
  //    (fast 20261225-114838)
  await admin.getByRole('button', { name: 'Thao tác cho anna@example.com' }).click();
  await admin.getByRole('button', { name: 'Khóa anna@example.com' }).click();
  await expect(admin.getByRole('dialog')).toContainText('Người dùng sẽ bị đăng xuất trong tối đa 15 phút.');
  await admin.getByRole('dialog').getByRole('button', { name: 'Khóa' }).click();
  await expect(admin.getByRole('row', { name: /anna@example\.com/ })).toContainText('Đã khóa');

  // 6. A new sign-in shows the disabled message
  const again = await learnerCtx.newPage();
  await again.goto('/login');
  await again.getByLabel('Email').fill('anna@example.com');
  await again.getByLabel('Mật khẩu').fill('learner password 1');
  await again.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(again.getByRole('alert')).toHaveText('Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên.');

  await learnerCtx.close();
  await adminCtx.close();
});

test('@fast-20261219-113633 sign up with a name; the admin finds it by name; the header greets', async ({
  browser,
}) => {
  const fake = new FakeAccounts();
  fake.users.push({
    id: '00000000-0000-4000-8000-000000000009',
    name: 'Other',
    email: 'other@example.com',
    password: 'x',
    status: 'active',
    createdAt: new Date().toISOString(),
    lastSignInAt: null,
  });
  const learnerCtx = await browser.newContext();
  const adminCtx = await browser.newContext();
  await prepare(learnerCtx, fake);
  await prepare(adminCtx, fake);
  const learner = await learnerCtx.newPage();
  const admin = await adminCtx.newPage();

  // a name outside the rule is refused on the page
  await learner.goto('/signup');
  await learner.waitForLoadState('networkidle');
  await learner.getByLabel('Tên').fill('Hoàng');
  await learner.getByLabel('Email').fill('mai@example.com');
  await learner.getByLabel('Mật khẩu', { exact: true }).fill('learner password 1');
  await learner.getByLabel('Nhập lại mật khẩu').fill('learner password 1');
  await learner.getByRole('checkbox', { name: 'Tôi đã hiểu và đồng ý.' }).check();
  await learner.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(
    learner.getByText('Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự.'),
  ).toBeVisible();

  // a valid name is sent trimmed
  await learner.getByLabel('Tên').fill('  Windy H ');
  await learner.getByLabel('Mật khẩu', { exact: true }).fill('learner password 1');
  await learner.getByLabel('Nhập lại mật khẩu').fill('learner password 1');
  await learner.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(learner.getByRole('status')).toContainText('Tài khoản đang chờ quản trị viên duyệt');

  // the admin sees the name and finds the account by part of it
  await admin.goto('/admin');
  await admin.getByLabel('Email').fill('admin@example.com');
  await admin.getByLabel('Mật khẩu').fill('admin password 1');
  await admin.getByRole('button', { name: 'Đăng nhập' }).click();
  // spec 006: sign-in lands on the Dashboard page; the users page is one click away
  await expect(admin).toHaveURL(/\/admin\/dashboard$/);
  await admin.getByRole('navigation', { name: 'Quản trị' }).getByRole('link', { name: 'Người dùng' }).click();
  await expect(admin.getByRole('columnheader', { name: 'Tên' })).toBeVisible();
  await admin.getByLabel('Tìm email hoặc tên').fill('WIND');
  await expect(admin.getByRole('row', { name: /other@example\.com/ })).toHaveCount(0);
  const row = admin.getByRole('row', { name: /mai@example\.com/ });
  await expect(row.getByRole('cell').first()).toHaveText('Windy H');
  await admin.getByRole('button', { name: 'Duyệt mai@example.com' }).click();
  await expect(row).toContainText('Đang hoạt động');

  // the learner signs in and is greeted by name
  await learner.goto('/login');
  await learner.getByLabel('Email').fill('mai@example.com');
  await learner.getByLabel('Mật khẩu').fill('learner password 1');
  await learner.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(learner.getByText('Xin chào, Windy H')).toBeVisible();

  await learnerCtx.close();
  await adminCtx.close();
});
