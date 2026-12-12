import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const EMPTY_PAGE = { items: [], page: 1, pageSize: 50, total: 0, pendingCount: 0 };

/** The admin client uses the global fetch; the learner client gets the same mock. */
function renderAdmin(path: string, routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend({ 'POST /auth/refresh': [problem(401, 'Unauthorized')], ...routes });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(path, fetch) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('admin sign-in page (spec 003 US3)', () => {
  it('signs in and opens the user management page', async () => {
    const { router, fetch } = renderAdmin('/admin/login', {
      'GET /admin/session': [codedProblem(401, 'admin_session_required')],
      'POST /admin/login': [json(200, SESSION)],
      'GET /admin/users': [json(200, EMPTY_PAGE)],
    });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'admin password');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('heading', { name: 'Quản lý người dùng' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/users');
    const call = fetch.mock.calls.find(([u]) => u === '/api/admin/login');
    expect(new Headers(call?.[1].headers).get('Authorization')).toBeNull();
  });

  it('shows the wrong-credentials message', async () => {
    renderAdmin('/admin/login', {
      'GET /admin/session': [codedProblem(401, 'admin_session_required')],
      'POST /admin/login': [codedProblem(401, 'invalid_credentials')],
    });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email hoặc mật khẩu không đúng.');
  });

  it('sends a visitor without an admin session from /admin to the sign-in page', async () => {
    const { router } = renderAdmin('/admin', {
      'GET /admin/session': [codedProblem(401, 'admin_session_required')],
    });
    expect(await screen.findByRole('heading', { name: 'Đăng nhập quản trị' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/login');
  });

  it('goes back to sign-in with a message when the session expires', async () => {
    const { router } = renderAdmin('/admin/users', {
      'GET /admin/session': [json(200, SESSION)],
      'GET /admin/users': [codedProblem(401, 'admin_session_required')],
    });
    expect(await screen.findByText('Phiên quản trị đã hết hạn. Hãy đăng nhập lại.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/login');
  });

  it('signs out', async () => {
    const { router, fetch } = renderAdmin('/admin/users', {
      'GET /admin/session': [json(200, SESSION)],
      'GET /admin/users': [json(200, EMPTY_PAGE)],
      'POST /admin/logout': [noContent()],
    });
    const user = userEvent.setup();
    expect(await screen.findByText('admin@example.com')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByRole('heading', { name: 'Đăng nhập quản trị' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/login');
    expect(fetch.mock.calls.some(([u]) => u === '/api/admin/logout')).toBe(true);
  });
});
