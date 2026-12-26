import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const user = (
  email: string,
  status: 'pending' | 'active' | 'disabled',
  lastSignInAt: string | null = null,
  name: string | null = null,
) => ({
  id: `id-${email.split('@')[0]}`,
  name,
  email,
  status,
  createdAt: '2026-12-12T08:00:00Z',
  lastSignInAt,
});
const page = (items: ReturnType<typeof user>[], extra: object = {}) =>
  json(200, {
    items,
    page: 1,
    pageSize: 50,
    total: items.length,
    pendingCount: items.filter((u) => u.status === 'pending').length,
    ...extra,
  });

const USERS = [
  user('anna@example.com', 'pending'),
  user('bob@example.com', 'active', '2026-12-12T09:00:00Z', 'Bob 2'),
  user('carl@example.com', 'disabled'),
];

function renderUsers(routes: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/users': [page(USERS)],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp('/admin/users', fetch) };
}

const row = async (email: string) => (await screen.findByRole('cell', { name: email })).closest('tr')!;
const calls = (fetch: ReturnType<typeof mockBackend>, path: string) =>
  fetch.mock.calls.filter(([u]) => String(u).startsWith(path));

/**
 * Fast 20261225-114838: the row actions live in the row's "Thao tác" menu (only "Duyệt" stays in
 * the row). `rowAction` opens the menu of the row named in the action and returns the action;
 * `opened` opens a row's menu before checking which actions it offers.
 */
async function opened(r: HTMLElement): Promise<HTMLElement> {
  const trigger = within(r).getByRole('button', { name: /^Thao tác cho / });
  if (trigger.getAttribute('aria-expanded') !== 'true') await userEvent.setup().click(trigger);
  return r;
}
async function rowAction(name: string): Promise<HTMLElement> {
  const r = await row(name.slice(name.lastIndexOf(' ') + 1));
  return within(r).queryByRole('button', { name }) ?? within(await opened(r)).getByRole('button', { name });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('UsersPage (spec 003 US4)', () => {
  it('shows the five columns, the pending count and "Chưa từng" for no sign-in', async () => {
    renderUsers();
    expect(await screen.findByRole('heading', { name: 'Quản lý người dùng' })).toBeInTheDocument();
    for (const h of ['Email', 'Trạng thái', 'Ngày đăng ký', 'Đăng nhập gần nhất', 'Thao tác']) {
      expect(await screen.findByRole('columnheader', { name: h })).toBeInTheDocument();
    }
    expect(screen.getByText('Đang chờ duyệt: 1')).toBeInTheDocument();
    expect(within(await row('anna@example.com')).getByText('Chưa từng')).toBeInTheDocument();
    expect(within(await row('anna@example.com')).getByText('Chờ duyệt')).toBeInTheDocument();
  });

  it('shows the name column, with "—" when there is no name (fast 20261219-113633)', async () => {
    renderUsers();
    await row('anna@example.com');
    expect(screen.queryByRole('columnheader', { name: 'Tên' })).toBeInTheDocument();
    // the name is the first column
    expect(within(await row('bob@example.com')).getAllByRole('cell')[0]).toHaveTextContent(/^Bob 2$/);
    expect(within(await row('anna@example.com')).getAllByRole('cell')[0]).toHaveTextContent(/^—$/);
  });

  it('sends the status filter, the search and the page to the api', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(USERS, { total: 120 })],
    });
    const u = userEvent.setup();
    await row('anna@example.com');
    await u.selectOptions(screen.getByLabelText('Trạng thái'), 'pending');
    await waitFor(() =>
      expect(calls(fetch, '/api/admin/users?').some(([x]) => String(x).includes('status=pending'))).toBe(
        true,
      ),
    );
    await u.type(screen.getByLabelText('Tìm email hoặc tên'), 'ann');
    await waitFor(() =>
      expect(calls(fetch, '/api/admin/users?').some(([x]) => String(x).includes('q=ann'))).toBe(true),
    );
    await u.click(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() =>
      expect(calls(fetch, '/api/admin/users?').some(([x]) => String(x).includes('page=2'))).toBe(true),
    );
  });

  it('approves at once and reloads the list', async () => {
    const { fetch } = renderUsers({
      'POST /admin/users/id-anna/approve': [json(200, user('anna@example.com', 'active'))],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Duyệt anna@example.com' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-anna/approve')).toHaveLength(1));
    await waitFor(() =>
      expect(
        calls(fetch, '/api/admin/users').filter(([, i]) => (i as RequestInit).method === 'GET').length,
      ).toBeGreaterThan(1),
    );
  });

  it('asks before rejecting, and does nothing on cancel', async () => {
    const { fetch } = renderUsers({ 'POST /admin/users/id-anna/reject': [noContent()] });
    const u = userEvent.setup();
    await u.click(await rowAction('Từ chối anna@example.com'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Từ chối và xóa yêu cầu của anna@example.com?');
    await u.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetch, '/api/admin/users/id-anna/reject')).toHaveLength(0);

    await u.click(await rowAction('Từ chối anna@example.com'));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Từ chối' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-anna/reject')).toHaveLength(1));
  });

  it('shows the 409 message and reloads the list', async () => {
    const { fetch } = renderUsers({
      'POST /admin/users/id-anna/approve': [codedProblem(409, 'status_changed', { currentStatus: null })],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Duyệt anna@example.com' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tài khoản vừa được thay đổi. Danh sách đã được tải lại.',
    );
    await waitFor(() =>
      expect(
        calls(fetch, '/api/admin/users').filter(([, i]) => (i as RequestInit).method === 'GET').length,
      ).toBeGreaterThan(1),
    );
  });
});

describe('UsersPage disable and enable (spec 003 US6)', () => {
  it('offers Khóa only for active and Mở khóa only for disabled accounts', async () => {
    renderUsers();
    const pending = await row('anna@example.com');
    expect(within(await opened(pending)).queryByRole('button', { name: /^Khóa/ })).not.toBeInTheDocument();
    expect(await rowAction('Khóa bob@example.com')).toBeInTheDocument();
    expect(
      within(await opened(await row('bob@example.com'))).queryByRole('button', { name: /Mở khóa/ }),
    ).not.toBeInTheDocument();
    expect(await rowAction('Mở khóa carl@example.com')).toBeInTheDocument();
  });

  it('asks before disabling, with the 15-minute note', async () => {
    const { fetch } = renderUsers({
      'POST /admin/users/id-bob/disable': [json(200, user('bob@example.com', 'disabled'))],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Khóa bob@example.com'));
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Khóa tài khoản bob@example.com? Người dùng sẽ bị đăng xuất trong tối đa 15 phút.',
    );
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Khóa' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-bob/disable')).toHaveLength(1));
  });
});

describe('UsersPage daily quota (spec 004 US2, T047)', () => {
  const withQuota = [
    { ...user('anna@example.com', 'active'), dailyLessonQuota: { mode: 'default', value: 1 } },
    { ...user('bob@example.com', 'active'), dailyLessonQuota: { mode: 'custom', value: 3 } },
    { ...user('carl@example.com', 'active'), dailyLessonQuota: { mode: 'unlimited', value: null } },
  ];
  const quotaPage = () => json(200, { items: withQuota, page: 1, pageSize: 50, total: 3, pendingCount: 0 });

  it('shows the quota column', async () => {
    renderUsers({ 'GET /admin/users': [quotaPage()] });
    expect(await screen.findByRole('columnheader', { name: 'Bài mới mỗi ngày' })).toBeInTheDocument();
    expect(within(await row('anna@example.com')).getByText('Mặc định (1)')).toBeInTheDocument();
    expect(within(await row('bob@example.com')).getByText('3')).toBeInTheDocument();
    expect(within(await row('carl@example.com')).getByText('Không giới hạn')).toBeInTheDocument();
  });

  it('sets a number, checks the range, and reloads the list', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [quotaPage()],
      'PUT /admin/users/id-anna/daily-quota': [json(200, withQuota[0])],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Đặt số bài mỗi ngày anna@example.com'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /Mặc định/ })).toBeChecked();
    await u.click(within(dialog).getByRole('radio', { name: 'Số bài' }));
    await u.type(within(dialog).getByLabelText(/Số bài mỗi ngày/), '1001');
    await u.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Số bài phải là số nguyên từ 0 đến 1000.');
    expect(calls(fetch, '/api/admin/users/id-anna/daily-quota')).toHaveLength(0);

    await u.clear(within(dialog).getByLabelText(/Số bài mỗi ngày/));
    await u.type(within(dialog).getByLabelText(/Số bài mỗi ngày/), '3');
    await u.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const call = calls(fetch, '/api/admin/users/id-anna/daily-quota')[0];
    expect((call?.[1] as RequestInit).method).toBe('PUT');
    expect(JSON.parse(String(call?.[1].body))).toEqual({ mode: 'custom', value: 3 });
    expect(screen.getByRole('status')).toHaveTextContent('Đã đặt số bài mới mỗi ngày cho anna@example.com.');
    await waitFor(() =>
      expect(
        calls(fetch, '/api/admin/users').filter(([, i]) => (i as RequestInit).method === 'GET').length,
      ).toBeGreaterThan(1),
    );
  });

  it('sets "no limit" and back to the default', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [quotaPage()],
      'PUT /admin/users/id-bob/daily-quota': [json(200, withQuota[1])],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Đặt số bài mỗi ngày bob@example.com'));
    expect(within(screen.getByRole('dialog')).getByLabelText(/Số bài mỗi ngày/)).toHaveValue(3);
    await u.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Không giới hạn' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-bob/daily-quota')).toHaveLength(1));
    expect(JSON.parse(String(calls(fetch, '/api/admin/users/id-bob/daily-quota')[0]?.[1].body))).toEqual({
      mode: 'unlimited',
    });

    await u.click(await rowAction('Đặt số bài mỗi ngày bob@example.com'));
    await u.click(within(screen.getByRole('dialog')).getByRole('radio', { name: /Mặc định/ }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-bob/daily-quota')).toHaveLength(2));
    expect(JSON.parse(String(calls(fetch, '/api/admin/users/id-bob/daily-quota')[1]?.[1].body))).toEqual({
      mode: 'default',
    });
  });

  it('shows the api range message on 422 invalid_quota', async () => {
    renderUsers({
      'GET /admin/users': [quotaPage()],
      'PUT /admin/users/id-anna/daily-quota': [codedProblem(422, 'invalid_quota')],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Đặt số bài mỗi ngày anna@example.com'));
    await u.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Không giới hạn' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lưu' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
      'Số bài phải là số nguyên từ 0 đến 1000.',
    );
  });
});

describe('UsersPage set password (spec 003 US7)', () => {
  it('checks the two fields, then saves and closes', async () => {
    const { fetch } = renderUsers({ 'POST /admin/users/id-bob/password': [noContent()] });
    const u = userEvent.setup();
    await u.click(await rowAction('Đặt mật khẩu mới bob@example.com'));
    const dialog = screen.getByRole('dialog');

    await u.type(within(dialog).getByLabelText('Mật khẩu mới'), 'short');
    await u.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Mật khẩu cần ít nhất 8 ký tự.');

    await u.clear(within(dialog).getByLabelText('Mật khẩu mới'));
    await u.type(within(dialog).getByLabelText('Mật khẩu mới'), 'a long password');
    await u.type(within(dialog).getByLabelText('Nhập lại mật khẩu mới'), 'another one');
    await u.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Hai mật khẩu không khớp.');

    await u.clear(within(dialog).getByLabelText('Nhập lại mật khẩu mới'));
    await u.type(within(dialog).getByLabelText('Nhập lại mật khẩu mới'), 'a long password');
    await u.click(within(dialog).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const call = calls(fetch, '/api/admin/users/id-bob/password')[0];
    expect(JSON.parse(String(call?.[1].body))).toEqual({ password: 'a long password' });
    expect(screen.getByRole('status')).toHaveTextContent('Đã đặt mật khẩu mới cho bob@example.com.');
  });
});

describe('UsersPage library access (spec 004 US3, T049)', () => {
  const withAccess = (email: string, status: 'pending' | 'active' | 'disabled', libraryAccess: boolean) => ({
    ...user(email, status),
    libraryAccess,
    dailyLessonQuota: { mode: 'default', value: 1 },
  });
  const ACCESS_USERS = [
    withAccess('anna@example.com', 'active', false),
    withAccess('bob@example.com', 'active', true),
    withAccess('carl@example.com', 'disabled', false),
  ];
  const puts = (fetch: ReturnType<typeof mockBackend>) =>
    fetch.mock.calls.filter(
      ([u, i]) => (i as RequestInit).method === 'PUT' && String(u).endsWith('/library-access'),
    );

  it('shows the access column and turns access on after confirmation', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(ACCESS_USERS)],
      'PUT /admin/users/id-anna/library-access': [json(200, { ...ACCESS_USERS[0], libraryAccess: true })],
    });
    const u = userEvent.setup();
    const anna = await row('anna@example.com');
    expect(screen.getByRole('columnheader', { name: 'Thư viện' })).toBeInTheDocument();
    expect(within(anna).getByText('Không')).toBeInTheDocument();
    expect(within(await row('bob@example.com')).getByText('Có')).toBeInTheDocument();

    await u.click(await rowAction('Bật thư viện anna@example.com'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Cho anna@example.com xem thư viện?');
    await u.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(puts(fetch)).toHaveLength(0);

    await u.click(await rowAction('Bật thư viện anna@example.com'));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bật thư viện' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã cho anna@example.com xem thư viện.');
    expect(puts(fetch)).toHaveLength(1);
    expect(JSON.parse(String((puts(fetch)[0]![1] as RequestInit).body))).toEqual({ enabled: true });
  });

  it('turns access off with its own warning, and offers no switch on disabled accounts', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(ACCESS_USERS)],
      'PUT /admin/users/id-bob/library-access': [json(200, { ...ACCESS_USERS[1], libraryAccess: false })],
    });
    const u = userEvent.setup();
    await row('bob@example.com');
    expect(
      within(await opened(await row('carl@example.com'))).queryByRole('button', {
        name: /^(Bật|Tắt) thư viện carl/,
      }),
    ).not.toBeInTheDocument();
    await u.click(await rowAction('Tắt thư viện bob@example.com'));
    expect(screen.getByRole('dialog')).toHaveTextContent('tiến độ vẫn được giữ');
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tắt thư viện' }));
    await waitFor(() => expect(puts(fetch)).toHaveLength(1));
    expect(JSON.parse(String((puts(fetch)[0]![1] as RequestInit).body))).toEqual({ enabled: false });
  });
});

describe('UsersPage AI access (spec 013 FR-035)', () => {
  const AI_USERS = [
    { ...user('anna@example.com', 'active'), aiEnabled: false },
    { ...user('bob@example.com', 'pending'), aiEnabled: true },
  ];

  it('shows who may use AI, and turns it on and off with one click', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(AI_USERS)],
      'PUT /admin/users/id-anna/ai-access': [json(200, { ...AI_USERS[0], aiEnabled: true })],
      'PUT /admin/users/id-bob/ai-access': [json(200, { ...AI_USERS[1], aiEnabled: false })],
    });
    const u = userEvent.setup();
    const anna = await row('anna@example.com');
    expect(screen.getByRole('columnheader', { name: 'AI' })).toBeInTheDocument();
    expect(within(anna).getByText('Chưa bật')).toBeInTheDocument();
    expect(within(await row('bob@example.com')).getByText('Được dùng')).toBeInTheDocument();

    await u.click(await rowAction('Bật AI anna@example.com'));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã bật AI cho anna@example.com.');
    await u.click(await rowAction('Tắt AI bob@example.com'));
    expect(await screen.findByText('Đã tắt AI của bob@example.com.')).toBeInTheDocument();

    const bodies = fetch.mock.calls
      .filter(([url]) => String(url).endsWith('/ai-access'))
      .map(([url, init]) => [String(url), JSON.parse(String((init as RequestInit).body))]);
    expect(bodies).toEqual([
      ['/api/admin/users/id-anna/ai-access', { enabled: true }],
      ['/api/admin/users/id-bob/ai-access', { enabled: false }],
    ]);
  });
});

describe('UsersPage move lessons to library (spec 004 US5, T066)', () => {
  const LESSONS = {
    items: [
      {
        id: 'l-1',
        title: 'Talk one',
        source: 'youtube',
        durationS: 120,
        status: 'ready',
        createdAt: '2026-12-12T08:00:00Z',
      },
      {
        id: 'l-2',
        title: null,
        source: 'audio',
        durationS: 60,
        status: 'ready',
        createdAt: '2026-12-11T08:00:00Z',
      },
      {
        id: 'l-3',
        title: 'Still waiting',
        source: 'youtube',
        durationS: null,
        status: 'queued',
        createdAt: '2026-12-10T08:00:00Z',
      },
    ],
  };
  const moves = (fetch: ReturnType<typeof mockBackend>) => calls(fetch, '/api/admin/library/move');
  const openMove = async (u: ReturnType<typeof userEvent.setup>) => {
    await u.click(await rowAction('Chuyển bài vào thư viện bob@example.com'));
    return screen.getByRole('dialog');
  };

  it('lists only ready lessons and moves the chosen ones', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users/id-bob/lessons': [json(200, LESSONS)],
      'POST /admin/library/move': [json(200, { moved: 2 })],
    });
    const u = userEvent.setup();
    const dialog = await openMove(u);
    const one = await within(dialog).findByRole('checkbox', { name: /Talk one/ });
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2);
    expect(within(dialog).queryByText(/Still waiting/)).not.toBeInTheDocument();
    await u.click(one);
    await u.click(within(dialog).getByRole('checkbox', { name: /Bài học · Audio/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Chuyển 2 bài' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Đã chuyển 2 bài của bob@example.com vào thư viện.',
    );
    expect(JSON.parse(String((moves(fetch)[0]![1] as RequestInit).body))).toEqual({
      userId: 'id-bob',
      videoIds: ['l-1', 'l-2'],
    });
  });

  it('says nothing was moved on 409 already_in_library', async () => {
    renderUsers({
      'GET /admin/users/id-bob/lessons': [json(200, LESSONS)],
      'POST /admin/library/move': [codedProblem(409, 'already_in_library')],
    });
    const u = userEvent.setup();
    const dialog = await openMove(u);
    await u.click(await within(dialog).findByRole('checkbox', { name: /Talk one/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Chuyển 1 bài' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Có bài đã có trong thư viện. Không bài nào được chuyển.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('UsersPage moderator role (spec 005 US1, T035)', () => {
  const withRole = (email: string, status: 'pending' | 'active' | 'disabled', isModerator: boolean) => ({
    ...user(email, status),
    libraryAccess: false,
    isModerator,
    dailyLessonQuota: { mode: 'default', value: 1 },
  });
  const ROLE_USERS = [
    withRole('anna@example.com', 'active', false),
    withRole('bob@example.com', 'active', true),
    withRole('carl@example.com', 'disabled', true),
    withRole('dan@example.com', 'pending', false),
  ];
  const puts = (fetch: ReturnType<typeof mockBackend>) =>
    fetch.mock.calls.filter(
      ([u, i]) => (i as RequestInit).method === 'PUT' && String(u).endsWith('/moderator'),
    );
  const gets = (fetch: ReturnType<typeof mockBackend>) =>
    calls(fetch, '/api/admin/users').filter(([, i]) => (i as RequestInit).method === 'GET');

  it('shows the Moderator column with a label on moderators', async () => {
    renderUsers({ 'GET /admin/users': [page(ROLE_USERS)] });
    const anna = await row('anna@example.com');
    const header = screen.getByRole('columnheader', { name: 'Vai trò' });
    const col = within(header.closest('tr')!).getAllByRole('columnheader').indexOf(header);
    expect(within(anna).getAllByRole('cell')[col]).toHaveTextContent(/^—$/);
    expect(within(await row('bob@example.com')).getAllByRole('cell')[col]).toHaveTextContent(/^Moderator$/);
    // the flag is kept while the account is disabled (spec US1 #5)
    expect(within(await row('carl@example.com')).getAllByRole('cell')[col]).toHaveTextContent(/^Moderator$/);
  });

  it('treats a row without isModerator as not a moderator', async () => {
    renderUsers();
    const anna = await row('anna@example.com');
    const header = screen.getByRole('columnheader', { name: 'Vai trò' });
    const col = within(header.closest('tr')!).getAllByRole('columnheader').indexOf(header);
    expect(within(anna).getAllByRole('cell')[col]).toHaveTextContent(/^—$/);
  });

  it('sends moderator=true with the "Chỉ moderator" filter, and nothing when it is off', async () => {
    const { fetch } = renderUsers({ 'GET /admin/users': [page(ROLE_USERS)] });
    const u = userEvent.setup();
    await row('anna@example.com');
    expect(gets(fetch).some(([x]) => String(x).includes('moderator='))).toBe(false);
    await u.click(screen.getByRole('checkbox', { name: 'Chỉ moderator' }));
    await waitFor(() => expect(gets(fetch).some(([x]) => String(x).includes('moderator=true'))).toBe(true));
    const before = gets(fetch).length;
    await u.click(screen.getByRole('checkbox', { name: 'Chỉ moderator' }));
    await waitFor(() => expect(gets(fetch).length).toBeGreaterThan(before));
    expect(String(gets(fetch).at(-1)![0])).not.toContain('moderator=');
  });

  it('offers "Đặt làm moderator" only on active non-moderators and "Bỏ quyền moderator" on moderators', async () => {
    renderUsers({ 'GET /admin/users': [page(ROLE_USERS)] });
    const anna = await row('anna@example.com');
    expect(await rowAction('Đặt làm moderator anna@example.com')).toBeInTheDocument();
    expect(
      within(await opened(anna)).queryByRole('button', { name: /Bỏ quyền moderator/ }),
    ).not.toBeInTheDocument();
    const bob = await row('bob@example.com');
    expect(await rowAction('Bỏ quyền moderator bob@example.com')).toBeInTheDocument();
    expect(
      within(await opened(bob)).queryByRole('button', { name: /Đặt làm moderator/ }),
    ).not.toBeInTheDocument();
    // a disabled moderator can still lose the role; a pending account cannot get it
    expect(await rowAction('Bỏ quyền moderator carl@example.com')).toBeInTheDocument();
    expect(
      within(await opened(await row('dan@example.com'))).queryByRole('button', { name: /moderator/ }),
    ).not.toBeInTheDocument();
  });

  it('asks before giving the role, does nothing on cancel, then sends enabled=true and reloads', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(ROLE_USERS)],
      'PUT /admin/users/id-anna/moderator': [json(200, { ...ROLE_USERS[0], isModerator: true })],
    });
    const u = userEvent.setup();
    await row('anna@example.com');
    await u.click(await rowAction('Đặt làm moderator anna@example.com'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Cho anna@example.com quyền sửa bài trong thư viện và xem báo cáo?');
    await u.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(puts(fetch)).toHaveLength(0);

    await u.click(await rowAction('Đặt làm moderator anna@example.com'));
    const before = gets(fetch).length;
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đặt làm moderator' }));
    await waitFor(() => expect(puts(fetch)).toHaveLength(1));
    expect(JSON.parse(String((puts(fetch)[0]![1] as RequestInit).body))).toEqual({ enabled: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(gets(fetch).length).toBeGreaterThan(before));
  });

  it('removes the role with enabled=false', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(ROLE_USERS)],
      'PUT /admin/users/id-bob/moderator': [json(200, { ...ROLE_USERS[1], isModerator: false })],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Bỏ quyền moderator bob@example.com'));
    await waitFor(() => expect(puts(fetch)).toHaveLength(1));
    expect(JSON.parse(String((puts(fetch)[0]![1] as RequestInit).body))).toEqual({ enabled: false });
  });

  it('shows the "changed" message on 409 not_active and reloads', async () => {
    const { fetch } = renderUsers({
      'GET /admin/users': [page(ROLE_USERS)],
      'PUT /admin/users/id-anna/moderator': [codedProblem(409, 'not_active')],
    });
    const u = userEvent.setup();
    await u.click(await rowAction('Đặt làm moderator anna@example.com'));
    const before = gets(fetch).length;
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đặt làm moderator' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tài khoản vừa được thay đổi. Danh sách đã được tải lại.',
    );
    await waitFor(() => expect(gets(fetch).length).toBeGreaterThan(before));
  });
});

describe('UsersPage admin design system (fast 20261220-192028)', () => {
  /** Class names of an element and its ancestors (CSS module names keep the class name). */
  const ancestorClasses = (el: Element) => {
    const out: string[] = [];
    for (let e: Element | null = el.parentElement; e; e = e.parentElement) out.push(String(e.className));
    return out.join(' ');
  };

  it('shows each account status with a semantic tone, an icon and its text', async () => {
    renderUsers();
    const expected = [
      ['anna@example.com', 'Chờ duyệt', 'warning'],
      ['bob@example.com', 'Đang hoạt động', 'success'],
      ['carl@example.com', 'Đã khóa', 'error'],
    ] as const;
    for (const [email, text, tone] of expected) {
      const badge = within(await row(email)).getByText(text);
      expect(badge).toHaveAttribute('data-tone', tone);
      expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('has one h1 in the page header and the list inside a table card', async () => {
    renderUsers();
    await row('anna@example.com');
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('Quản lý người dùng');
    expect(ancestorClasses(h1s[0]!)).toMatch(/pageHead/);
    const tableAncestors = ancestorClasses(screen.getByRole('table'));
    expect(tableAncestors).toMatch(/_tableWrap_/);
    expect(tableAncestors).toMatch(/_card_/);
  });

  it('shows the moderator role as a badge', async () => {
    renderUsers({
      'GET /admin/users': [page([{ ...user('bob@example.com', 'active'), isModerator: true } as never])],
    });
    const badge = within(await row('bob@example.com')).getByText('Moderator');
    expect(badge.tagName).toBe('SPAN');
    expect(badge.className).toMatch(/brand-pink/);
  });
});

describe('UsersPage row actions in a menu (fast 20261225-114838)', () => {
  it('shows only "Thao tác" in an active row; the actions appear when the menu opens', async () => {
    renderUsers();
    const bob = await row('bob@example.com');
    const menu = within(bob).getByRole('button', { name: 'Thao tác cho bob@example.com' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(within(bob).queryByRole('button', { name: 'Khóa bob@example.com' })).not.toBeInTheDocument();
    expect(
      within(bob).queryByRole('button', { name: 'Đặt mật khẩu mới bob@example.com' }),
    ).not.toBeInTheDocument();
    await userEvent.setup().click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(within(bob).getByRole('button', { name: 'Khóa bob@example.com' })).toBeInTheDocument();
    expect(within(bob).getByRole('button', { name: 'Đặt mật khẩu mới bob@example.com' })).toBeInTheDocument();
    expect(
      within(bob).getByRole('button', { name: 'Chuyển bài vào thư viện bob@example.com' }),
    ).toBeInTheDocument();
  });

  it('keeps "Duyệt" visible for a pending account and puts "Từ chối" in the menu', async () => {
    renderUsers();
    const anna = await row('anna@example.com');
    expect(within(anna).getByRole('button', { name: 'Duyệt anna@example.com' })).toBeInTheDocument();
    expect(within(anna).queryByRole('button', { name: 'Từ chối anna@example.com' })).not.toBeInTheDocument();
    await userEvent
      .setup()
      .click(within(anna).getByRole('button', { name: 'Thao tác cho anna@example.com' }));
    expect(within(anna).getByRole('button', { name: 'Từ chối anna@example.com' })).toBeInTheDocument();
  });
});

describe('UsersPage admin account (fast 20261225-074000)', () => {
  const withAdmin = [
    { ...user('boss@example.com', 'active'), libraryAccess: false, isModerator: false, isAdmin: true },
    { ...user('anna@example.com', 'active'), libraryAccess: false, isModerator: false, isAdmin: false },
  ];

  it('labels the admin and offers no lock, password or moderator action on that row', async () => {
    renderUsers({ 'GET /admin/users': [page(withAdmin)] });
    const boss = within(await opened(await row('boss@example.com')));
    expect(boss.getByText('Quản trị viên')).toBeInTheDocument();
    expect(boss.queryByRole('button', { name: 'Khóa boss@example.com' })).not.toBeInTheDocument();
    expect(boss.queryByRole('button', { name: 'Đặt mật khẩu mới boss@example.com' })).not.toBeInTheDocument();
    expect(boss.queryByRole('button', { name: 'Đặt làm moderator boss@example.com' })).not.toBeInTheDocument();
    // library access and the daily quota of one's own account stay
    expect(boss.getByRole('button', { name: 'Bật thư viện boss@example.com' })).toBeInTheDocument();
    expect(boss.getByRole('button', { name: 'Đặt số bài mỗi ngày boss@example.com' })).toBeInTheDocument();

    const anna = within(await opened(await row('anna@example.com')));
    expect(anna.queryByText('Quản trị viên')).not.toBeInTheDocument();
    expect(anna.getByRole('button', { name: 'Khóa anna@example.com' })).toBeInTheDocument();
    expect(anna.getByRole('button', { name: 'Đặt mật khẩu mới anna@example.com' })).toBeInTheDocument();
  });
});
