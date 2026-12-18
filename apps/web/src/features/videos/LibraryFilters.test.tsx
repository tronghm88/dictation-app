import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Video } from '../../api';
import { json, mockBackend, renderApp } from '../../test/renderApp';

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };
const BIZ = 'bbbbbbbb-0000-4000-8000-000000000001';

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

const FILTERS = {
  categories: [{ id: BIZ, name: 'Business English' }],
  levels: ['B1', 'B2'],
  tags: ['interview', 'travel'],
};

const lesson = (over: Partial<Video>): Video => ({
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  source: 'youtube',
  youtubeId: 'dQw4w9WgXcQ',
  title: 'Lesson',
  durationS: 60,
  status: 'ready',
  lastError: null,
  createdAt: '2026-12-01T08:00:00Z',
  tags: [],
  ...over,
});

const TALK = lesson({
  id: 'eeeeeeee-0000-4000-8000-000000000002',
  title: 'Interview talk',
  origin: 'library',
  category: { id: BIZ, name: 'Business English' },
  level: 'B1',
  tags: ['interview'],
});

const videoUrls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/api/videos'));

const backend = (extra: Parameters<typeof mockBackend>[0] = {}) =>
  mockBackend({
    ...signedIn,
    'GET /videos': [json(200, [TALK])],
    'GET /me/limits': [limits(true)],
    'GET /library/categories': [
      json(200, { categories: [{ id: BIZ, name: 'Business English', lessonCount: 1 }], uncategorizedCount: 0 }),
    ],
    'GET /library/filters': [json(200, FILTERS)],
    ...extra,
  });

describe('LibraryFilters on a category page (spec 004 FR-035; fast 20261217-223000)', () => {
  it('offers the used levels and tags and combines them with the category', async () => {
    const fetch = backend();
    renderApp(`/library/${BIZ}`, fetch);
    const user = userEvent.setup();
    const level = await screen.findByRole('combobox', { name: 'Trình độ' });
    expect(within(level).getAllByRole('option').map((o) => o.textContent)).toEqual(['Tất cả', 'B1', 'B2']);
    // The category is chosen by opening it.
    expect(screen.queryByRole('combobox', { name: 'Chủ đề' })).not.toBeInTheDocument();

    await user.selectOptions(level, 'B1');
    await user.click(screen.getByRole('button', { name: 'interview' }));
    expect(screen.getByRole('button', { name: 'interview' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'travel' }));
    await waitFor(() =>
      expect(videoUrls(fetch)).toContain(
        `/api/videos?origin=library&categoryId=${BIZ}&level=B1&tag=interview&tag=travel`,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    expect(screen.getByRole('combobox', { name: 'Trình độ' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Bỏ lọc' })).not.toBeInTheDocument();
  });

  it('says no lesson matches, not that the category is empty', async () => {
    renderApp(`/library/${BIZ}`, backend({ 'GET /videos': [json(200, [TALK]), json(200, [])] }));
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Trình độ' }), 'B2');
    expect(await screen.findByText('Không có bài nào khớp bộ lọc.')).toBeInTheDocument();
    expect(screen.queryByText('Chủ đề này chưa có bài nào.')).not.toBeInTheDocument();
  });

  it('is not on "File của tôi"', async () => {
    const fetch = backend({ 'GET /videos': [json(200, [lesson({ title: 'My talk', origin: 'mine' })])] });
    renderApp('/videos', fetch);
    await screen.findByText('My talk');
    expect(screen.queryByRole('group', { name: 'Lọc bài thư viện' })).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/library/filters')).toBe(false);
  });
});
