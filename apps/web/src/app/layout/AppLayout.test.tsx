import { screen } from '@testing-library/react';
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
    expect(await screen.findByRole('heading', { name: 'Luyện nghe' })).toBeInTheDocument();
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href') ?? '').not.toMatch(/^\/admin/);
    }
  });
});
