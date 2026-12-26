import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Video } from '../../api';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';
import { VIDEO_LIST_POLL_MS, progressText, videoListPollInterval } from './VideoListPage';
import { recordingStore } from '../shadowing/deviceStore';

vi.mock('../shadowing/deviceStore', async () => {
  const { memoryRecordingStore } = await import('../../test/memoryRecordingStore');
  return { recordingStore: memoryRecordingStore() };
});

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
  fetch.mock.calls.filter(([u, init]) => u.split('?')[0] === '/api/videos' && init.method === 'GET').length;

function itemFor(title: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(title));
  if (!item) throw new Error(`No list item for ${title}`);
  return item;
}

const openAddForm = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'Thêm bài học' }));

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
  it('opens at /videos with the add button and says when there is no lesson', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [])] });
    renderApp('/videos', fetch);

    expect(await screen.findByRole('heading', { level: 1, name: 'Luyện tập' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thêm bài học' })).toBeInTheDocument();
    expect(await screen.findByText('Bạn chưa có bài nào. Hãy bấm "Thêm bài học".')).toBeInTheDocument();
  });

  it('shows a ready lesson as a tile with only thumbnail and name; others keep status and error', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [ready, queued, processing, failed])],
    });
    renderApp('/videos', fetch);

    const link = await screen.findByRole('link', { name: 'Ready talk' });
    expect(link).toHaveAttribute('href', `/videos/${ready.id}`);
    expect(link.querySelector('img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
    expect(link).toHaveTextContent(/^Ready talk$/);
    expect(itemFor('Ready talk')).not.toHaveTextContent(/Sẵn sàng|10:05|Thêm lúc/);
    expect(itemFor('Queued talk')).toHaveTextContent('Đang chờ');
    // No title yet: the YouTube id is shown instead.
    expect(itemFor('proc1234567')).toHaveTextContent('Đang xử lý');
    expect(itemFor('Broken talk')).toHaveTextContent('Lỗi');
    expect(itemFor('Broken talk')).toHaveTextContent('Video is private');

    // Only a ready video can be opened.
    expect(within(itemFor('Queued talk')).queryByRole('link')).toBeNull();
    expect(within(itemFor('Broken talk')).queryByRole('link')).toBeNull();
  });

  it('shows the error of an earlier try while a video is retried', async () => {
    const retrying: Video = { ...queued, lastError: 'Network timeout' };
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [retrying])] });
    renderApp('/videos', fetch);

    await screen.findByText('Queued talk');
    expect(itemFor('Queued talk')).toHaveTextContent(
      'Lần thử trước bị lỗi, sẽ thử lại. Lỗi: Network timeout',
    );
  });

  it('says the retry is running while a video with an earlier error is processed', async () => {
    const running: Video = { ...queued, status: 'processing', lastError: 'Network timeout' };
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [running])] });
    renderApp('/videos', fetch);

    await screen.findByText('Queued talk');
    expect(itemFor('Queued talk')).toHaveTextContent(
      'Lần thử trước bị lỗi, đang thử lại. Lỗi: Network timeout',
    );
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
    await openAddForm(user);
    await user.type(screen.getByLabelText('Link YouTube'), '  https://youtu.be/newvideo123  ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm video');
    const post = fetch.mock.calls.find(([u, init]) => u === '/api/videos' && init.method === 'POST');
    expect(JSON.parse(String(post?.[1].body))).toEqual({ url: 'https://youtu.be/newvideo123' });
    expect(new Headers(post?.[1].headers).get('Authorization')).toBe('Bearer tok');
    expect(await screen.findByText('newvideo123')).toBeInTheDocument();
    expect(itemFor('newvideo123')).toHaveTextContent('Đang chờ');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await openAddForm(user);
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
    await openAddForm(user);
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
    await openAddForm(user);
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

    await openAddForm(user);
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
    await openAddForm(user);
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

    await openAddForm(user);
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

    await openAddForm(user);
    await user.type(await screen.findByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Không thêm được video. Hãy thử lại.');
  });

  it('asks for a link before calling the api', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /videos': [json(200, [])] });
    renderApp('/videos', fetch);
    const user = userEvent.setup();

    await openAddForm(user);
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

    await openAddForm(user);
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
    expect(await screen.findByRole('link', { name: 'Queued talk' })).toBeInTheDocument();
    expect(getCalls(fetch)).toBe(2);

    await act(() => vi.advanceTimersByTimeAsync(VIDEO_LIST_POLL_MS * 3));
    expect(getCalls(fetch)).toBe(2);
  });
});

const limits = (over: Record<string, unknown> = {}) =>
  json(200, {
    dailyLessonQuota: 1,
    usedToday: 0,
    resetsAt: '2026-12-14T00:00:00+07:00',
    libraryAccess: true,
    libraryEnabled: true,
    maxYoutubeMin: 30,
    maxAudioMb: 50,
    maxAudioMin: 30,
    ...over,
  });

describe('VideoListPage progress and cancel (spec 004 US2, T039)', () => {
  const WAITING_ID = 'dddddddd-0000-0000-0000-000000000001';
  const waiting = (over: Partial<Video> = {}) =>
    video({
      id: WAITING_ID,
      title: 'Waiting talk',
      status: 'queued',
      origin: 'mine',
      progress: { stage: 'waiting', queuePosition: 4, capReached: false },
      cancellable: true,
      ...over,
    });
  const deletes = (fetch: ReturnType<typeof mockBackend>) =>
    fetch.mock.calls.filter(([, init]) => init.method === 'DELETE');

  it('polls every 10 s', () => {
    expect(VIDEO_LIST_POLL_MS).toBe(10_000);
  });

  it('shows the queue position, the cap note, the worker stage and the failure reason', async () => {
    const capped = waiting({
      id: 'dddddddd-0000-0000-0000-000000000002',
      title: 'Capped talk',
      progress: { stage: 'waiting', queuePosition: 9, capReached: true },
    });
    const working = video({
      id: 'dddddddd-0000-0000-0000-000000000003',
      title: 'Working talk',
      status: 'processing',
      progress: { stage: 'transcribing', queuePosition: null, capReached: false },
    });
    const tooLong = video({
      id: 'dddddddd-0000-0000-0000-000000000004',
      title: 'Long talk',
      status: 'failed',
      errorCode: 'too_long',
      lastError: 'duration over limit',
    });
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [waiting(), capped, working, tooLong])],
      'GET /me/limits': [limits()],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Waiting talk');
    expect(itemFor('Waiting talk')).toHaveTextContent('Đang chờ: còn 3 bài trước bài của bạn.');
    expect(itemFor('Capped talk')).toHaveTextContent(
      'Đang chờ: hôm nay đã đạt giới hạn xử lý. Bài của bạn sẽ bắt đầu vào ngày mai.',
    );
    expect(itemFor('Working talk')).toHaveTextContent('Đang xử lý: chép lời');
    await waitFor(() => expect(itemFor('Long talk')).toHaveTextContent('Video này dài hơn 30 phút.'));
  });

  it('names the quiz writing stage (spec 007)', () => {
    const lesson = video({
      status: 'processing',
      progress: { stage: 'writing_quiz', queuePosition: null, capReached: false },
    });
    expect(progressText(lesson)).toBe('Đang xử lý: tạo quiz');
  });

  it('keeps polling while a lesson is waiting and stops when it is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [
        json(200, [waiting()]),
        json(200, [waiting({ status: 'ready', progress: null, cancellable: false })]),
      ],
      'GET /me/limits': [limits()],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Waiting talk');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByRole('link', { name: 'Waiting talk' })).toBeInTheDocument();
    const before = getCalls(fetch);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(getCalls(fetch)).toBe(before);
  });

  it('asks before cancelling; cancel calls DELETE and reloads the list and the quota', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [waiting()]), json(200, [])],
      'GET /me/limits': [limits({ usedToday: 1 }), limits({ usedToday: 0 })],
      [`DELETE /videos/${WAITING_ID}`]: [new Response(null, { status: 204 })],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await screen.findByText('Waiting talk');
    await user.click(screen.getByRole('button', { name: 'Hủy bài: Waiting talk' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Hủy bài này? Bạn có thể thêm bài khác trong hôm nay.');
    await user.click(within(dialog).getByRole('button', { name: 'Không' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(deletes(fetch)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Hủy bài: Waiting talk' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy bài' }));
    await waitFor(() => expect(screen.queryByText('Waiting talk')).not.toBeInTheDocument());
    expect(deletes(fetch)).toHaveLength(1);
    await openAddForm(user);
    await waitFor(() => expect(screen.getByTestId('quota-line')).toHaveTextContent('Bài mới hôm nay: 0/1'));
  });

  it('shows cancel.started when the worker took the lesson first (409)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [waiting()])],
      'GET /me/limits': [limits()],
      [`DELETE /videos/${WAITING_ID}`]: [codedProblem(409, 'already_started')],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hủy bài: Waiting talk' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy bài' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bài đã bắt đầu xử lý, không thể hủy nữa.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has no cancel action on lessons that are not cancellable', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [
        json(200, [waiting({ cancellable: false }), video({ title: 'Lib', origin: 'library' })]),
      ],
      'GET /me/limits': [limits()],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Waiting talk');
    expect(screen.queryByRole('button', { name: /^Hủy bài/ })).not.toBeInTheDocument();
  });
});

describe('VideoListPage audio lessons and delete (spec 002 US3, T053)', () => {
  const AUDIO_ID = 'ffffffff-0000-0000-0000-000000000001';
  const audio = video({
    id: AUDIO_ID,
    source: 'audio',
    youtubeId: null,
    title: 'Episode 12 - Daily Routines',
    durationS: 125,
    origin: 'mine',
  });
  const untitled = video({
    id: 'ffffffff-0000-0000-0000-000000000002',
    source: 'audio',
    youtubeId: null,
    title: null,
    status: 'failed',
    origin: 'mine',
  });
  const libAudio = video({
    id: 'ffffffff-0000-0000-0000-000000000003',
    source: 'audio',
    youtubeId: null,
    title: 'Library audio',
    origin: 'library',
  });
  const deletes = (fetch: ReturnType<typeof mockBackend>) =>
    fetch.mock.calls.filter(([, init]) => init.method === 'DELETE');

  it('shows the shared placeholder thumbnail on audio lessons', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [audio, untitled, ready])],
      'GET /me/limits': [limits()],
    });
    renderApp('/videos', fetch);
    const tile = await screen.findByRole('link', { name: 'Audio Episode 12 - Daily Routines' });
    expect(within(tile).getByRole('img', { name: 'Audio' })).toHaveAttribute('src', '/audio-placeholder.svg');
    expect(itemFor('Episode 12')).not.toHaveTextContent('2:05');
    // Audio lessons have no YouTube id: the title falls back to "Bài học".
    expect(within(itemFor('Bài học')).getByText('Lỗi')).toBeInTheDocument();
    expect(within(itemFor('Ready talk')).queryByRole('img', { name: 'Audio' })).not.toBeInTheDocument();
  });

  it('asks before deleting an own lesson, then calls DELETE and reloads the list', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [audio, libAudio]), json(200, [libAudio])],
      'GET /me/limits': [limits()],
      [`DELETE /videos/${AUDIO_ID}`]: [new Response(null, { status: 204 })],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Xóa bài: Episode 12 - Daily Routines' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Xóa bài này?');
    await user.click(within(dialog).getByRole('button', { name: 'Không' }));
    expect(deletes(fetch)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Xóa bài: Episode 12 - Daily Routines' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa bài' }));
    await waitFor(() => expect(screen.queryByText('Episode 12 - Daily Routines')).not.toBeInTheDocument());
    expect(deletes(fetch)).toHaveLength(1);
    expect(deletes(fetch)[0]?.[0]).toBe(`/api/videos/${AUDIO_ID}`);
  });

  describe('the shadowing recording on this device (spec 008)', () => {
    const token = `h.${btoa(JSON.stringify({ sub: 'ann' }))}.s`;
    const recording = (userId: string, videoId: string) => ({
      userId,
      videoId,
      recordingId: 'r1',
      status: 'done' as const,
      mimeType: 'audio/webm',
      startS: 0,
      endS: 5,
      recordedMs: 5000,
      marks: [],
      createdAt: '2026-12-25T00:00:00Z',
    });
    const left = async () => [
      ...(await recordingStore.find('ann', AUDIO_ID)).map((m) => m.userId),
      ...(await recordingStore.find('bob', AUDIO_ID)).map((m) => m.userId),
    ];

    async function deleteLesson(response: Response) {
      await recordingStore.create(recording('ann', AUDIO_ID));
      await recordingStore.create(recording('bob', AUDIO_ID));
      const fetch = mockBackend({
        'POST /auth/refresh': [json(200, { accessToken: token })],
        'GET /videos': [json(200, [audio])],
        'GET /me/limits': [limits()],
        [`DELETE /videos/${AUDIO_ID}`]: [response],
      });
      renderApp('/videos', fetch);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Xóa bài: Episode 12 - Daily Routines' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa bài' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }

    it('goes with a deleted lesson, only for the account that deleted it', async () => {
      await deleteLesson(new Response(null, { status: 204 }));
      await waitFor(async () => expect(await left()).toEqual(['bob']));
    });

    it('stays when the lesson could not be deleted', async () => {
      await deleteLesson(codedProblem(502, 'audio_store_unavailable'));
      await screen.findByRole('alert');
      expect(await left()).toEqual(['ann', 'bob']);
    });
  });

  it('has no delete action on library lessons or on lessons still in preparation', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [libAudio, queued])],
      'GET /me/limits': [limits()],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Library audio');
    expect(screen.queryByRole('button', { name: /^Xóa bài/ })).not.toBeInTheDocument();
  });

  it('shows an error when the stored audio cannot be deleted (502)', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [audio])],
      'GET /me/limits': [limits()],
      [`DELETE /videos/${AUDIO_ID}`]: [codedProblem(502, 'audio_store_unavailable')],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Xóa bài: Episode 12 - Daily Routines' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa bài' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không xóa được bài. Hãy thử lại.');
    expect(screen.getByText('Episode 12 - Daily Routines')).toBeInTheDocument();
  });
});

describe('exercise status on lesson tiles (spec 007 T061, FR-034)', () => {
  type Practice = NonNullable<Video['practice']>;
  const practised = (title: string, practice: Practice, over: Partial<Video> = {}) =>
    video({ id: `aaaaaaaa-0000-0000-0000-${title.padStart(12, '0')}`, title, practice, ...over });

  it('shows both exercises of a ready lesson inside its link, with the latest final score', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [
        json(200, [
          practised('new', { dictation: 'not_started', quiz: 'not_started', quizScore: null }),
          practised('busy', { dictation: 'in_progress', quiz: 'in_progress', quizScore: null }),
          practised('done', { dictation: 'done', quiz: 'done', quizScore: 80 }),
          practised('zero', { dictation: 'done', quiz: 'done', quizScore: 0 }),
          practised('gone', { dictation: 'done', quiz: 'done', quizScore: null }),
          practised('none', { dictation: 'in_progress', quiz: 'unavailable', quizScore: null }),
        ]),
      ],
    });
    renderApp('/videos', fetch);
    await screen.findByRole('link', { name: /new/ });
    const text = (title: string) => within(itemFor(title)).getByRole('link');
    expect(text('new')).toHaveTextContent('Nghe hiểu: chưa làm');
    expect(text('new')).toHaveTextContent('Nghe chép: chưa làm');
    expect(text('busy')).toHaveTextContent('Nghe hiểu: đang làm');
    expect(text('busy')).toHaveTextContent('Nghe chép: đang làm');
    expect(text('done')).toHaveTextContent('Nghe hiểu: 80');
    expect(text('done')).toHaveTextContent('Nghe chép: xong');
    expect(text('zero')).toHaveTextContent('Nghe hiểu: 0');
    // Every question of the latest try was removed: done, with no score left.
    expect(text('gone')).toHaveTextContent('Nghe hiểu: xong');
    expect(text('none')).not.toHaveTextContent('Nghe hiểu');
    expect(text('none')).toHaveTextContent('Nghe chép: đang làm');
  });

  it('shows no status on a lesson that is not ready', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [
        json(200, [practised('wait', { dictation: 'not_started', quiz: 'unavailable', quizScore: null }, { status: 'queued' })]),
      ],
    });
    renderApp('/videos', fetch);
    await screen.findByText('Đang chờ');
    expect(itemFor('wait')).not.toHaveTextContent('Nghe chép');
  });
});
