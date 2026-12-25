import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

/** Fast change 20261225-074000, "Admin button" and "One sign-out". */
const backend = (isAdmin: boolean) =>
  mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' }), problem(401, 'Unauthorized')],
    'GET /me/role': [json(200, { isModerator: false, isAdmin })],
    'POST /admin/logout': [noContent()],
    'POST /auth/logout': [noContent()],
  });

describe('learner header', () => {
  it('shows the admin button to an admin', async () => {
    renderApp('/videos', backend(true));
    const link = await within(await screen.findByRole('banner')).findByRole('link', { name: 'Quản trị' });
    expect(link).toHaveAttribute('href', '/admin/dashboard');
  });

  it('shows no admin button to a learner', async () => {
    const fetch = backend(false);
    renderApp('/videos', fetch);
    await screen.findByRole('heading', { name: 'Luyện nghe' });
    await screen.findByRole('banner');
    expect(screen.queryByRole('link', { name: 'Quản trị' })).not.toBeInTheDocument();
  });

  it('ends the admin session too when the learner signs out', async () => {
    const fetch = backend(true);
    renderApp('/videos', fetch);
    await userEvent.click(await screen.findByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(fetch.mock.calls.map(([u]) => u)).toEqual(
      expect.arrayContaining(['/api/admin/logout', '/api/auth/logout']),
    );
  });
});
