// Fast change 20261217-223000: one menu item "Luyện nghe" with the tabs "Thư viện" / "File của tôi".
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Video } from '../../api';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };

const limits = (access: boolean) =>
  json(200, {
    dailyLessonQuota: 1,
    usedToday: 0,
    resetsAt: '2026-12-14T00:00:00+07:00',
    libraryAccess: access,
    libraryEnabled: true,
    maxYoutubeMin: 30,
    maxAudioMb: 50,
    maxAudioMin: 30,
  });

const lesson = (over: Partial<Video>): Video => ({
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  source: 'youtube',
  youtubeId: 'dQw4w9WgXcQ',
  title: 'My talk',
  durationS: 605,
  status: 'ready',
  lastError: null,
  createdAt: '2026-12-01T08:00:00Z',
  origin: 'mine',
  ...over,
});

const menu = () => within(screen.getByRole('navigation', { name: 'Điều hướng chính' }));
const tabs = () => screen.getByRole('navigation', { name: 'Luyện nghe' });
const listUrls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.map(([u]) => u).filter((u) => u.split('?')[0] === '/api/videos');

describe('"Luyện nghe" menu item and tabs (fast 20261217-223000)', () => {
  it('has one menu item that opens the library tab; the other tab shows only own lessons', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, { categories: [], uncategorizedCount: 1 })],
      'GET /videos': [json(200, [lesson({})])],
      'GET /streak': [json(200, {})],
    });
    const { router } = renderApp('/settings/language', fetch);
    const user = userEvent.setup();
    await waitFor(() =>
      expect(menu().getByRole('link', { name: /Luyện nghe/ })).toHaveAttribute('href', '/library'),
    );
    expect(menu().queryByRole('link', { name: /Video|Thư viện/ })).not.toBeInTheDocument();

    await user.click(menu().getByRole('link', { name: /Luyện nghe/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Luyện nghe' })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Chủ đề' })).toBeInTheDocument();
    expect(within(tabs()).getByRole('link', { name: 'Thư viện' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(tabs()).getByRole('link', { name: 'File của tôi' }));
    expect(await screen.findByRole('link', { name: 'My talk' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/videos');
    expect(within(tabs()).getByRole('link', { name: 'File của tôi' })).toHaveAttribute('aria-current', 'page');
    expect(menu().getByRole('link', { name: /Luyện nghe/ })).toHaveAttribute('aria-current', 'page');
    expect(listUrls(fetch).every((u) => u === '/api/videos?origin=mine')).toBe(true);
  });

  it('opens own lessons and has no library tab without library access', async () => {
    const moved = lesson({ id: 'eeeeeeee-0000-4000-8000-000000000002', title: 'Moved talk', origin: 'library' });
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(false)],
      'GET /videos': [json(200, [lesson({}), moved])],
    });
    renderApp('/videos', fetch);
    expect(await screen.findByRole('link', { name: 'My talk' })).toBeInTheDocument();
    expect(menu().getByRole('link', { name: /Luyện nghe/ })).toHaveAttribute('href', '/videos');
    expect(screen.queryByRole('link', { name: 'Thư viện' })).not.toBeInTheDocument();
    // FR-009a: a lesson moved to the library stays reachable, labelled, without a delete action.
    const tile = screen.getByRole('link', { name: 'Moved talk' }).closest('li')!;
    expect(within(tile).getByText('Thư viện')).toBeInTheDocument();
    expect(within(tile).queryByRole('button')).not.toBeInTheDocument();
    expect(listUrls(fetch).every((u) => u === '/api/videos')).toBe(true);
  });

  it('says the library is not open at /library without access', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(false)],
      'GET /library/categories': [codedProblem(404, 'not_found')],
    });
    renderApp('/library', fetch);
    expect(await screen.findByText('Thư viện chưa mở cho tài khoản của bạn.')).toBeInTheDocument();
  });
});
