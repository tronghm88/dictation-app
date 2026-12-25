import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

describe('AuthProvider and protected routes', () => {
  it('redirects to login when the silent refresh fails', async () => {
    const fetch = mockBackend({ 'POST /auth/refresh': [problem(401, 'Unauthorized')] });
    const { router } = renderApp('/stats', fetch);

    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: '/stats' });
  });

  it('opens the protected page when the silent refresh works', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok', expiresIn: 900 })],
    });
    const { router, api } = renderApp('/stats', fetch);

    expect(await screen.findByRole('heading', { name: 'Thống kê' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/stats');
    expect(api.getAccessToken()).toBe('tok');
    expect(screen.getByRole('navigation', { name: 'Điều hướng chính' })).toBeInTheDocument();
    // Only one refresh request even with the StrictMode effect re-run.
    expect(fetch.mock.calls.filter(([u]) => u === '/api/auth/refresh')).toHaveLength(1);
  });

  it('revokes the session even when the access token has expired (fast 20261225-074000)', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'old' }), json(200, { accessToken: 'new' })],
      'POST /auth/logout': [problem(401, 'Unauthorized'), noContent()],
    });
    renderApp('/videos', fetch);
    await userEvent.click(await screen.findByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([u]) => u === '/api/auth/logout')).toHaveLength(2);
  });

  it('sends the user to login after logout', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
      'POST /auth/logout': [noContent()],
    });
    const { router, api } = renderApp('/videos', fetch);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Đăng xuất' }));

    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(api.getAccessToken()).toBeNull();
  });

  it('becomes anonymous when a request stays 401 after refresh', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok' }), problem(401, 'Expired')],
      'GET /devices': [problem(401, 'Unauthorized')],
    });
    const { router } = renderApp('/settings/workers', fetch);

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.state).toEqual({ from: '/settings/workers' });
  });
});
