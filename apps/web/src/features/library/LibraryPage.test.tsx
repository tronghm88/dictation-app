// Fast change 20261214-203557 (spec 004 US6, library-discovery): browse library categories, open
// one, choose a YouTube or audio lesson to practise.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Video } from '../../api';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };
const BIZ = 'bbbbbbbb-0000-4000-8000-000000000001';
const TRAVEL = 'bbbbbbbb-0000-4000-8000-000000000002';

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

const CATEGORIES = {
  categories: [
    { id: BIZ, name: 'Business English', lessonCount: 2 },
    { id: TRAVEL, name: 'Travel', lessonCount: 1 },
  ],
  uncategorizedCount: 1,
};

const lesson = (over: Partial<Video>): Video => ({
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  source: 'youtube',
  youtubeId: 'dQw4w9WgXcQ',
  title: 'Lesson',
  durationS: 605,
  status: 'ready',
  lastError: null,
  createdAt: '2026-12-01T08:00:00Z',
  origin: 'library',
  category: { id: BIZ, name: 'Business English' },
  level: null,
  tags: [],
  ...over,
});

const YT = lesson({ id: 'eeeeeeee-0000-4000-8000-000000000002', title: 'Job interview', level: 'B1', tags: ['interview'] });
const AUDIO = lesson({
  id: 'eeeeeeee-0000-4000-8000-000000000003',
  source: 'audio',
  youtubeId: null,
  title: 'Office phone call',
  durationS: 95,
});

describe('library discovery (fast 20261214-203557)', () => {
  it('lists categories in the given order with their counts, then "Chưa phân loại"', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
    });
    renderApp('/library', fetch);
    const list = await screen.findByRole('list', { name: 'Chủ đề' });
    const links = within(list).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      'Business English2 bài',
      'Travel1 bài',
      'Chưa phân loại1 bài',
    ]);
    expect(links[0]).toHaveAttribute('href', `/library/${BIZ}`);
    expect(links[2]).toHaveAttribute('href', '/library/none');
  });

  it('says the library is empty when no category and no uncategorized lesson is ready', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, { categories: [], uncategorizedCount: 0 })],
    });
    renderApp('/library', fetch);
    expect(await screen.findByText('Thư viện chưa có bài nào.')).toBeInTheDocument();
  });

  it('says the library is not open when the api answers 404', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(false)],
      'GET /library/categories': [codedProblem(404, 'not_found')],
    });
    renderApp('/library', fetch);
    expect(await screen.findByText('Thư viện chưa mở cho tài khoản của bạn.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Chủ đề' })).not.toBeInTheDocument();
  });

  it('opens a category: one tile per lesson with only the thumbnail and the name', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [YT, AUDIO])],
    });
    renderApp(`/library/${BIZ}`, fetch);
    expect(await screen.findByRole('heading', { name: 'Business English' })).toBeInTheDocument();
    const items = within(await screen.findByRole('list', { name: 'Bài học' })).getAllByRole('listitem');
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Job interview', 'Office phone call']);
    expect(items[0]!.querySelector('img')).toHaveAttribute(
      'src',
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    );
    // The placeholder names the type for screen readers (spec 002 FR-026).
    expect(within(items[1]!).getByRole('img', { name: 'Audio' })).toHaveAttribute('src', '/audio-placeholder.svg');
    expect(within(items[1]!).getByRole('link', { name: 'Audio Office phone call' })).toHaveAttribute(
      'href',
      `/videos/${AUDIO.id}`,
    );
    const listUrl = fetch.mock.calls.map(([u]) => u).find((u) => u.startsWith('/api/videos'));
    expect(listUrl).toBe(`/api/videos?origin=library&categoryId=${BIZ}`);
    expect(screen.getByRole('link', { name: '← Thư viện' })).toHaveAttribute('href', '/library');
  });

  it('gives the lesson page the category to go back to', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [YT])],
    });
    const { router } = renderApp(`/library/${BIZ}`, fetch);
    await userEvent.click(await screen.findByRole('link', { name: 'Job interview' }));
    expect(router.state.location.pathname).toBe(`/videos/${YT.id}`);
    expect(router.state.location.state).toEqual({ from: `/library/${BIZ}` });
  });

  it('shows a play symbol when the YouTube thumbnail cannot be loaded', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [YT])],
    });
    renderApp(`/library/${BIZ}`, fetch);
    const tile = await screen.findByRole('link', { name: 'Job interview' });
    fireEvent.error(tile.querySelector('img')!);
    expect(tile.querySelector('img')).toBeNull();
    expect(tile).toHaveTextContent('▶');
    expect(tile).toHaveAccessibleName('Job interview');
  });

  it('opens "Chưa phân loại" with categoryId=none', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [lesson({ category: null })])],
    });
    renderApp('/library/none', fetch);
    expect(await screen.findByRole('heading', { name: 'Chưa phân loại' })).toBeInTheDocument();
    const listUrl = fetch.mock.calls.map(([u]) => u).find((u) => u.startsWith('/api/videos'));
    expect(listUrl).toContain('categoryId=none');
  });

  it('says the category has no lessons and links back when the list is empty', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [])],
    });
    renderApp(`/library/${TRAVEL}`, fetch);
    expect(await screen.findByText('Chủ đề này chưa có bài nào.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: '← Thư viện' }));
    expect(await screen.findByRole('list', { name: 'Chủ đề' })).toBeInTheDocument();
  });
});

describe('"Sửa bài học" on library tiles (spec 005 FR-009, T061)', () => {
  const backend = (isModerator: boolean, videos: Video[]) =>
    mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /me/role': [json(200, { isModerator })],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, videos)],
    });

  it('shows moderators the editor link with the open report count on each tile', async () => {
    renderApp(`/library/${BIZ}`, backend(true, [{ ...YT, openReports: 3 }, { ...AUDIO, openReports: 0 }]));
    const items = within(await screen.findByRole('list', { name: 'Bài học' })).getAllByRole('listitem');
    const first = await within(items[0]!).findByRole('link', { name: /^Sửa bài học/ });
    expect(first).toHaveAttribute('href', `/videos/${YT.id}/edit`);
    expect(first).toHaveAccessibleName('Sửa bài học (3 báo cáo)');
    expect(within(first).getByTestId('open-reports')).toHaveTextContent('3');
    const second = within(items[1]!).getByRole('link', { name: 'Sửa bài học' });
    expect(second).toHaveAttribute('href', `/videos/${AUDIO.id}/edit`);
    expect(within(second).queryByTestId('open-reports')).not.toBeInTheDocument();
  });

  it('shows nothing new to learners who are not moderators', async () => {
    const fetch = backend(false, [YT]);
    renderApp(`/library/${BIZ}`, fetch);
    await screen.findByRole('link', { name: 'Job interview' });
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => u === '/api/me/role')).toBe(true));
    expect(screen.queryByRole('link', { name: /Sửa bài học/ })).not.toBeInTheDocument();
  });
});

describe('exercise status on library tiles (spec 007 T061, FR-034)', () => {
  it('shows both exercises on each tile of a category', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [{ ...YT, practice: { dictation: 'done', quiz: 'done', quizScore: 67 } }])],
    });
    renderApp(`/library/${BIZ}`, fetch);
    const link = await screen.findByRole('link', { name: /Job interview/ });
    expect(link).toHaveTextContent('Nghe hiểu: 67');
    expect(link).toHaveTextContent('Nghe chép: xong');
  });
});
