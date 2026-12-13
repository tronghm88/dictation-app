import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Video } from '../../api';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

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

const LIB_TAGGED = lesson({
  id: 'eeeeeeee-0000-4000-8000-000000000002',
  title: 'Interview talk',
  origin: 'library',
  category: { id: BIZ, name: 'Business English' },
  level: 'B1',
  tags: ['interview'],
});
const LIB_BARE = lesson({
  id: 'eeeeeeee-0000-4000-8000-000000000003',
  title: 'Unsorted talk',
  origin: 'library',
  category: null,
  level: null,
});
const MINE = lesson({ id: 'eeeeeeee-0000-4000-8000-000000000004', title: 'My talk', origin: 'mine' });

const videoUrls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/api/videos'));

function itemFor(title: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(title));
  if (!item) throw new Error(`No list item for ${title}`);
  return item;
}

describe('LibraryFilters (spec 004 US6, T059)', () => {
  it('offers the used categories, levels and tags, and sends them with origin=library', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [LIB_TAGGED, LIB_BARE, MINE]), json(200, [LIB_TAGGED])],
      'GET /me/limits': [limits(true)],
      'GET /library/filters': [json(200, FILTERS)],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    const category = await screen.findByRole('combobox', { name: 'Chủ đề' });
    expect(within(category).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Tất cả',
      'Business English',
    ]);
    const level = screen.getByRole('combobox', { name: 'Trình độ' });
    expect(within(level).getAllByRole('option').map((o) => o.textContent)).toEqual(['Tất cả', 'B1', 'B2']);

    await user.selectOptions(category, BIZ);
    await user.selectOptions(level, 'B1');
    await user.click(screen.getByRole('button', { name: 'interview' }));
    expect(screen.getByRole('button', { name: 'interview' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(videoUrls(fetch)).toContain(`/api/videos?origin=library&categoryId=${BIZ}&level=B1&tag=interview`),
    );
    await user.click(screen.getByRole('button', { name: 'travel' }));
    await waitFor(() =>
      expect(videoUrls(fetch)).toContain(
        `/api/videos?origin=library&categoryId=${BIZ}&level=B1&tag=interview&tag=travel`,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    expect(screen.getByRole('combobox', { name: 'Chủ đề' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Bỏ lọc' })).not.toBeInTheDocument();
  });

  it('names a library lesson without category or level "Chưa phân loại" / "Chưa có trình độ"', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [LIB_TAGGED, LIB_BARE, MINE])],
      'GET /me/limits': [limits(true)],
      'GET /library/filters': [json(200, FILTERS)],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Unsorted talk');
    expect(within(itemFor('Unsorted talk')).getByTestId('library-meta')).toHaveTextContent(
      'Chưa phân loại · Chưa có trình độ',
    );
    expect(within(itemFor('Interview talk')).getByTestId('library-meta')).toHaveTextContent(
      'Business English · B1 · interview',
    );
    // Own lessons have no category or tags (US6 scenario 7).
    expect(within(itemFor('My talk')).queryByTestId('library-meta')).not.toBeInTheDocument();
  });

  it('is not shown without library access, nor on "Mine"', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [MINE])],
      'GET /me/limits': [limits(false)],
      'GET /library/filters': [problem(404, 'Not found')],
    });
    renderApp('/videos', fetch);
    await screen.findByText('My talk');
    await screen.findByTestId('quota-line');
    expect(screen.queryByRole('group', { name: 'Lọc bài thư viện' })).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/library/filters')).toBe(false);
  });

  it('hides the bar when "Mine" is chosen', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [LIB_TAGGED, MINE])],
      'GET /me/limits': [limits(true)],
      'GET /library/filters': [json(200, FILTERS)],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await screen.findByRole('group', { name: 'Lọc bài thư viện' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Hiển thị' }), 'mine');
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Lọc bài thư viện' })).not.toBeInTheDocument(),
    );
  });
});
