import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Video } from '../../api';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';
import { VIDEO_LIST_POLL_MS, videoListPollInterval } from './VideoListPage';

const video = (over: Partial<Video>): Video => ({
  id: '00000000-0000-0000-0000-000000000000',
  youtubeId: 'dQw4w9WgXcQ',
  title: 'A talk',
  durationS: 605,
  status: 'ready' as const,
  lastError: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});

const ready = video({ id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Ready talk' });
const queued = video({ id: 'aaaaaaaa-0000-0000-0000-000000000002', title: 'Queued talk', status: 'queued' });
const processing = video({
  id: 'aaaaaaaa-0000-0000-0000-000000000003',
  title: null,
  youtubeId: 'proc1234567',
  status: 'processing',
});
const failed = video({
  id: 'aaaaaaaa-0000-0000-0000-000000000004',
  title: 'Broken talk',
  status: 'failed',
  lastError: 'Video is private',
});

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };
const getCalls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.filter(([u, init]) => u === '/api/videos' && init.method === 'GET').length;

function itemFor(title: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(title));
  if (!item) throw new Error(`No list item for ${title}`);
  return item;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('videoListPollInterval', () => {
  it('polls while a video is queued or processing', () => {
    expect(videoListPollInterval([ready, queued])).toBe(VIDEO_LIST_POLL_MS);
    expect(videoListPollInterval([processing])).toBe(VIDEO_LIST_POLL_MS);
  });

  it('stops when nothing is pending', () => {
    expect(videoListPollInterval([ready, failed])).toBe(false);
    expect(videoListPollInterval([])).toBe(false);
    expect(videoListPollInterval(undefined)).toBe(false);
  });
});

describe('VideoListPage (US1, FR-010..FR-012)', () => {
  it('opens at /videos and shows the add form with a labelled input', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [])] });
    renderApp('/', fetch);

    expect(await screen.findByRole('heading', { level: 1, name: 'Video' })).toBeInTheDocument();
    expect(screen.getByLabelText('Link YouTube')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thêm video' })).toBeInTheDocument();
    expect(await screen.findByText('Chưa có video nào. Hãy dán link YouTube ở trên.')).toBeInTheDocument();
  });

  it('lists every video with a status badge and the latest error', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [ready, queued, processing, failed])],
    });
    renderApp('/videos', fetch);

    await screen.findByText('Ready talk');
    expect(itemFor('Ready talk')).toHaveTextContent('Sẵn sàng');
    expect(itemFor('Ready talk')).toHaveTextContent('10:05');
    expect(itemFor('Queued talk')).toHaveTextContent('Đang chờ');
    // No title yet: the YouTube id is shown instead.
    expect(itemFor('proc1234567')).toHaveTextContent('Đang xử lý');
    expect(itemFor('Broken talk')).toHaveTextContent('Lỗi');
    expect(itemFor('Broken talk')).toHaveTextContent('Video is private');

    // Only a ready video can be opened.
    expect(
      within(itemFor('Ready talk')).getByRole('link', { name: 'Mở bài học: Ready talk' }),
    ).toHaveAttribute('href', `/videos/${ready.id}`);
    expect(within(itemFor('Queued talk')).queryByRole('link')).toBeNull();
    expect(within(itemFor('Broken talk')).queryByRole('link')).toBeNull();
  });

  it('shows the error of an earlier try while a video is retried', async () => {
    const retrying: Video = { ...queued, lastError: 'Network timeout' };
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [retrying])] });
    renderApp('/videos', fetch);

    await screen.findByText('Queued talk');
    expect(itemFor('Queued talk')).toHaveTextContent('Network timeout');
  });

  it('shows an alert when the list cannot be loaded', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [new Response('down', { status: 500 })],
    });
    renderApp('/videos', fetch);

    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được danh sách video.');
  });

  it('adds a new video, shows it as queued and clears the input', async () => {
    const created: Video = {
      ...queued,
      id: 'bbbbbbbb-0000-0000-0000-000000000001',
      title: null,
      youtubeId: 'newvideo123',
    };
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [ready]), json(200, [created, ready])],
      'POST /videos': [json(201, created)],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await screen.findByText('Ready talk');
    await user.type(screen.getByLabelText('Link YouTube'), '  https://youtu.be/newvideo123  ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm video');
    const post = fetch.mock.calls.find(([u, init]) => u === '/api/videos' && init.method === 'POST');
    expect(JSON.parse(String(post?.[1].body))).toEqual({ url: 'https://youtu.be/newvideo123' });
    expect(new Headers(post?.[1].headers).get('Authorization')).toBe('Bearer tok');
    expect(await screen.findByText('newvideo123')).toBeInTheDocument();
    expect(itemFor('newvideo123')).toHaveTextContent('Đang chờ');
    expect(screen.getByLabelText('Link YouTube')).toHaveValue('');
  });

  it('opens the existing lesson when a ready video is added again (F-02)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [ready])],
      'POST /videos': [json(200, ready)],
    });
    const { router } = renderApp('/videos', fetch);
    const user = userEvent.setup();

    await screen.findByText('Ready talk');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/videos/${ready.id}`));
  });

  it('says the video is already in the list when it is not ready yet (F-02)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [queued])],
      'POST /videos': [json(200, queued)],
    });
    const { router } = renderApp('/videos', fetch);
    const user = userEvent.setup();

    await screen.findByText('Queued talk');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Video này đã có trong danh sách');
    expect(router.state.location.pathname).toBe('/videos');
  });

  it('uses the 200 status, not the cached list, to detect an existing video (F-02)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'POST /videos': [json(200, queued)],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await screen.findByLabelText('Link YouTube');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Video này đã có trong danh sách');
  });

  it('explains the waiting limit on 409 too_many_waiting (spec 003 FR-043)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'POST /videos': [codedProblem(409, 'too_many_waiting', { limit: 3 })],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn đang có 3 video chờ xử lý. Hãy thêm video mới khi một video đã sẵn sàng.',
    );
  });

  it('shows the problem detail when the link is not a valid YouTube video (422)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'POST /videos': [
        json(
          422,
          {
            type: 'about:blank',
            title: 'Unprocessable Content',
            status: 422,
            detail: 'Not a YouTube video link',
          },
          'application/problem+json',
        ),
      ],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    const input = await screen.findByLabelText('Link YouTube');
    await user.type(input, 'https://example.com/x');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Not a YouTube video link');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveValue('https://example.com/x');
  });

  it('shows a general error when adding fails for another reason', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'POST /videos': [new Response('oops', { status: 503 })],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Không thêm được video. Hãy thử lại.');
  });

  it('asks for a link before calling the api', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [])] });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await screen.findByLabelText('Link YouTube');
    await user.type(screen.getByLabelText('Link YouTube'), '   ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy dán link video YouTube.');
    expect(fetch.mock.calls.some(([u, init]) => u === '/api/videos' && init.method === 'POST')).toBe(false);
  });

  it('submits with the Enter key', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'POST /videos': [json(201, queued)],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ{Enter}');

    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm video');
  });

  it('refreshes the list while a video is pending and stops when all are done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [queued]), json(200, [{ ...queued, status: 'ready' as const }])],
    });
    renderApp('/videos', fetch);

    await screen.findByText('Queued talk');
    expect(itemFor('Queued talk')).toHaveTextContent('Đang chờ');
    expect(getCalls(fetch)).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(VIDEO_LIST_POLL_MS));
    await waitFor(() => expect(itemFor('Queued talk')).toHaveTextContent('Sẵn sàng'));
    expect(getCalls(fetch)).toBe(2);

    await act(() => vi.advanceTimersByTimeAsync(VIDEO_LIST_POLL_MS * 3));
    expect(getCalls(fetch)).toBe(2);
  });
});
