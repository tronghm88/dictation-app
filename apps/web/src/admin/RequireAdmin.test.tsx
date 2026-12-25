import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

/** Fast change 20261225-074000, capability single-sign-in-admin-access. */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const EMPTY_PAGE = { items: [], page: 1, pageSize: 50, total: 0, pendingCount: 0 };
const NO_SESSION = codedProblem(401, 'admin_session_required');
const TOKEN = json(200, { accessToken: 'tok', expiresIn: 900 });

/** The admin client uses the global fetch; the learner client gets the same mock. */
function renderAt(path: string, routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/dashboard/warnings': [json(200, { items: [] })],
    'GET /admin/users': [json(200, EMPTY_PAGE)],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(path, fetch) };
}

const signIn = async () => {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'admin@example.com');
  await user.type(screen.getByLabelText('Mật khẩu'), 'admin password');
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
};
const called = (fetch: ReturnType<typeof mockBackend>, path: string) => fetch.mock.calls.some(([u]) => u === path);

afterEach(() => vi.unstubAllGlobals());

describe('admin pages use the one sign-in page', () => {
  it('sends a visitor to /login and back to the admin page after sign-in', async () => {
    const { router, fetch } = renderAt('/admin/users', {
      'GET /admin/session': [NO_SESSION, NO_SESSION, json(200, SESSION)],
      'POST /auth/login': [TOKEN],
      'GET /me/role': [json(200, { isModerator: false, isAdmin: true })],
    });
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    await signIn();

    expect(await screen.findByRole('heading', { name: 'Quản lý người dùng' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/users');
    expect(called(fetch, '/api/admin/login')).toBe(false);
  });

  it('asks a signed-in admin to sign in again when the admin session ended', async () => {
    const { router } = renderAt('/admin/users', {
      'POST /auth/refresh': [TOKEN],
      'GET /me/role': [json(200, { isModerator: false, isAdmin: true })],
      'GET /admin/session': [json(200, SESSION)],
      'GET /admin/users': [NO_SESSION],
    });
    expect(await screen.findByText('Phiên quản trị đã hết hạn. Hãy đăng nhập lại.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByLabelText('Mật khẩu')).toBeInTheDocument();
  });

  it('sends a signed-in learner who is not an admin to their lessons', async () => {
    const { router } = renderAt('/admin/users', {
      'POST /auth/refresh': [TOKEN],
      'GET /me/role': [json(200, { isModerator: false, isAdmin: false })],
      'GET /admin/session': [NO_SESSION],
    });
    expect(await screen.findByRole('heading', { name: 'Luyện nghe' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/videos');
  });

  it('opens the old admin sign-in address as the one sign-in page', async () => {
    const { router } = renderAt('/admin/login', { 'GET /admin/session': [NO_SESSION] });
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('signs out of both sessions from the admin pages', async () => {
    const { router, fetch } = renderAt('/admin/users', {
      'POST /auth/refresh': [TOKEN, problem(401, 'Unauthorized')],
      'GET /admin/session': [json(200, SESSION)],
      'POST /admin/logout': [noContent()],
      'POST /auth/logout': [noContent()],
    });
    expect(await screen.findByRole('heading', { name: 'Quản lý người dùng' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));

    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(called(fetch, '/api/admin/logout')).toBe(true);
    expect(called(fetch, '/api/auth/logout')).toBe(true);
  });

  it('has a way back to the lessons', async () => {
    renderAt('/admin/users', { 'GET /admin/session': [json(200, SESSION)] });
    const sidebar = await screen.findByRole('complementary', { name: 'Thanh bên quản trị' });
    expect(within(sidebar).getByRole('link', { name: 'Về trang học' })).toHaveAttribute('href', '/videos');
  });
});
