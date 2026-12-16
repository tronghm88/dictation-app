// Fast change 20261214-203557 (spec 004 US6, library-discovery): browse library categories, open
// one, choose a YouTube or audio lesson to practise.
import { screen, within } from '@testing-library/react';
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
  it('shows a "Thư viện" nav item only when the learner can see the library', async () => {
    const withAccess = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /videos': [json(200, [])],
    });
    const { unmount } = renderApp('/videos', withAccess);
    expect(await screen.findByRole('link', { name: /Thư viện/ })).toHaveAttribute('href', '/library');
    unmount();

    const without = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(false)],
      'GET /videos': [json(200, [])],
    });
    renderApp('/videos', without);
    expect(await screen.findByRole('heading', { name: 'Video' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Thư viện/ })).not.toBeInTheDocument();
  });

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

  it('opens a category: its YouTube and audio lessons with type, length, level, tags and "Mở bài học"', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/limits': [limits(true)],
      'GET /library/categories': [json(200, CATEGORIES)],
      'GET /videos': [json(200, [YT, AUDIO])],
    });
    renderApp(`/library/${BIZ}`, fetch);
    expect(await screen.findByRole('heading', { name: 'Business English' })).toBeInTheDocument();
    const items = within(await screen.findByRole('list', { name: 'Bài học' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Video')).toBeInTheDocument();
    expect(within(items[0]!).getByText('10:05 · B1 · interview')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Audio')).toBeInTheDocument();
    expect(within(items[1]!).getByText('1:35 · Chưa có trình độ')).toBeInTheDocument();
    expect(within(items[1]!).getByRole('link', { name: 'Mở bài học: Office phone call' })).toHaveAttribute(
      'href',
      `/videos/${AUDIO.id}`,
    );
    const listUrl = fetch.mock.calls.map(([u]) => u).find((u) => u.startsWith('/api/videos'));
    expect(listUrl).toContain('origin=library');
    expect(listUrl).toContain(`categoryId=${BIZ}`);
    expect(screen.getByRole('link', { name: '← Thư viện' })).toHaveAttribute('href', '/library');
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
