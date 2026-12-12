import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const user = (
  email: string,
  status: 'pending' | 'active' | 'disabled',
  lastSignInAt: string | null = null,
) => ({
  id: `id-${email.split('@')[0]}`,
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
  user('bob@example.com', 'active', '2026-12-12T09:00:00Z'),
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
    await u.type(screen.getByLabelText('Tìm email'), 'ann');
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
    await u.click(await screen.findByRole('button', { name: 'Từ chối anna@example.com' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Từ chối và xóa yêu cầu của anna@example.com?');
    await u.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetch, '/api/admin/users/id-anna/reject')).toHaveLength(0);

    await u.click(screen.getByRole('button', { name: 'Từ chối anna@example.com' }));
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
    expect(within(pending).queryByRole('button', { name: /^Khóa/ })).not.toBeInTheDocument();
    expect(
      within(await row('bob@example.com')).getByRole('button', { name: 'Khóa bob@example.com' }),
    ).toBeInTheDocument();
    expect(
      within(await row('bob@example.com')).queryByRole('button', { name: /Mở khóa/ }),
    ).not.toBeInTheDocument();
    expect(
      within(await row('carl@example.com')).getByRole('button', { name: 'Mở khóa carl@example.com' }),
    ).toBeInTheDocument();
  });

  it('asks before disabling, with the 15-minute note', async () => {
    const { fetch } = renderUsers({
      'POST /admin/users/id-bob/disable': [json(200, user('bob@example.com', 'disabled'))],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Khóa bob@example.com' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Khóa tài khoản bob@example.com? Người dùng sẽ bị đăng xuất trong tối đa 15 phút.',
    );
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Khóa' }));
    await waitFor(() => expect(calls(fetch, '/api/admin/users/id-bob/disable')).toHaveLength(1));
  });
});

describe('UsersPage set password (spec 003 US7)', () => {
  it('checks the two fields, then saves and closes', async () => {
    const { fetch } = renderUsers({ 'POST /admin/users/id-bob/password': [noContent()] });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Đặt mật khẩu mới bob@example.com' }));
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
