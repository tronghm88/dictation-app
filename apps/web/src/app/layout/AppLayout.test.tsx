import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { json, mockBackend, renderApp } from '../../test/renderApp';
import { NAV_ITEMS } from './navItems';

describe('AppLayout (spec 003 US8)', () => {
  it('has no link to the admin area', async () => {
    expect(NAV_ITEMS.some((i) => i.to.startsWith('/admin'))).toBe(false);
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
      'GET /videos': [json(200, [])],
    });
    renderApp('/videos', fetch);
    expect(await screen.findByRole('heading', { name: 'Luyện tập' })).toBeInTheDocument();
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href') ?? '').not.toMatch(/^\/admin/);
    }
  });
});

describe('AppLayout greeting (fast 20261219-113633)', () => {
  const me = (name: string | null) => ({ locale: 'vi', name, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 } });
  const backend = (name: string | null) =>
    mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
      'GET /videos': [json(200, [])],
      'GET /me/settings': [json(200, me(name))],
    });

  it('greets a learner who has a name', async () => {
    renderApp('/videos', backend('Windy'));
    expect(await screen.findByText('Xin chào, Windy')).toBeInTheDocument();
  });

  it('shows no greeting for a learner without a name', async () => {
    const fetch = backend(null);
    renderApp('/videos', fetch);
    expect(await screen.findByRole('heading', { name: 'Luyện tập' })).toBeInTheDocument();
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => u === '/api/me/settings')).toBe(true));
    // let the settings answer render before checking that nothing is shown
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/Xin chào/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument();
  });
});
