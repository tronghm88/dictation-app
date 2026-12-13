import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeXhr } from '../../test/fakeXhr';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };

const limits = (over: Record<string, unknown> = {}) =>
  json(200, {
    dailyLessonQuota: 1,
    usedToday: 0,
    resetsAt: '2026-12-14T00:00:00+07:00',
    libraryAccess: false,
    libraryEnabled: false,
    maxYoutubeMin: 30,
    maxAudioMb: 50,
    maxAudioMin: 30,
    ...over,
  });

const limitsCalls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.filter(([u]) => u === '/api/me/limits').length;

describe('add form quota (spec 004 US2, T039)', () => {
  it('shows the quota line and the length limit before adding', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 0, dailyLessonQuota: 3 })],
    });
    renderApp('/videos', fetch);
    const line = await screen.findByTestId('quota-line');
    expect(line).toHaveTextContent('Bài mới hôm nay: 0/3');
    expect(line).toHaveTextContent('Video dài tối đa 30 phút.');
  });

  it('says "Không giới hạn mỗi ngày" for an unlimited quota', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ dailyLessonQuota: null, usedToday: 4 })],
    });
    renderApp('/videos', fetch);
    expect(await screen.findByTestId('quota-line')).toHaveTextContent('Không giới hạn mỗi ngày');
  });

  it('shows quota.reached with the quota on 409 quota_reached, and reloads the quota', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 1 })],
      'POST /videos': [
        codedProblem(409, 'quota_reached', { quota: 1, resetsAt: '2026-12-14T00:00:00+07:00' }),
      ],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await screen.findByTestId('quota-line');
    const before = limitsCalls(fetch);
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn chỉ thêm được 1 bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam).',
    );
    await waitFor(() => expect(limitsCalls(fetch)).toBeGreaterThan(before));
  });

  it('updates the quota line after a lesson is added', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 0 }), limits({ usedToday: 1 })],
      'POST /videos': [
        json(201, { id: 'eeeeeeee-0000-0000-0000-000000000001', youtubeId: 'dQw4w9WgXcQ', status: 'queued' }),
      ],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    expect(await screen.findByTestId('quota-line')).toHaveTextContent('Bài mới hôm nay: 0/1');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));
    await waitFor(() => expect(screen.getByTestId('quota-line')).toHaveTextContent('Bài mới hôm nay: 1/1'));
  });
});

describe('add form "Audio file" tab (spec 002 US5, T065)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const MB = 1024 * 1024;
  const audioFile = (name = 'Episode 12.mp3', type = 'audio/mpeg', size?: number) => {
    const file = new File([new Uint8Array(16)], name, { type });
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    return file;
  };
  const NEW_LESSON = {
    id: 'eeeeeeee-0000-0000-0000-000000000009',
    source: 'audio',
    youtubeId: null,
    title: 'Episode 12',
    status: 'queued',
    origin: 'mine',
  };

  function setup(routes: Parameters<typeof mockBackend>[0] = {}, hold = false) {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits()],
      ...routes,
    });
    const xhr = installFakeXhr(fetch, { hold });
    renderApp('/videos', fetch);
    return { fetch, xhr };
  }

  async function openAudioTab(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByTestId('quota-line');
    await user.click(screen.getByRole('tab', { name: 'Từ file audio' }));
    return screen.getByLabelText('File audio') as HTMLInputElement;
  }

  it('has two tabs; the audio tab has a one-file input and shows the audio limits', async () => {
    setup();
    const user = userEvent.setup();
    expect(await screen.findByRole('tab', { name: 'Từ link YouTube' })).toHaveAttribute('aria-selected', 'true');
    const input = await openAudioTab(user);
    expect(screen.getByRole('tab', { name: 'Từ file audio' })).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).not.toHaveAttribute('multiple');
    expect(input.accept).toContain('audio/*');
    expect(screen.getByTestId('quota-line')).toHaveTextContent('File tối đa 50 MB, dài tối đa 30 phút.');
  });

  it('moves between tabs with the arrow keys', async () => {
    setup();
    const user = userEvent.setup();
    const youtube = await screen.findByRole('tab', { name: 'Từ link YouTube' });
    youtube.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Từ file audio' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Từ file audio' })).toHaveAttribute('aria-selected', 'true');
  });

  it('refuses a file over the size limit before the upload', async () => {
    const { xhr } = setup();
    const user = userEvent.setup();
    const input = await openAudioTab(user);
    await user.upload(input, audioFile('big.mp3', 'audio/mpeg', 51 * MB));
    expect(screen.getByRole('alert')).toHaveTextContent('File này lớn hơn 50 MB.');
    expect(screen.getByRole('button', { name: 'Tải lên' })).toBeDisabled();
    expect(xhr.sent).toHaveLength(0);
  });

  it('refuses a file that is not audio before the upload', async () => {
    const { xhr } = setup();
    const user = userEvent.setup({ applyAccept: false });
    const input = await openAudioTab(user);
    await user.upload(input, audioFile('report.pdf', 'application/pdf'));
    expect(screen.getByRole('alert')).toHaveTextContent('Đây không phải file audio được hỗ trợ.');
    expect(xhr.sent).toHaveLength(0);
  });

  it('refuses before the upload when today’s quota is used', async () => {
    const { xhr } = setup({ 'GET /me/limits': [limits({ usedToday: 1 })] });
    const user = userEvent.setup();
    const input = await openAudioTab(user);
    await user.upload(input, audioFile());
    expect(screen.getByRole('alert')).toHaveTextContent('Bạn chỉ thêm được 1 bài mới mỗi ngày.');
    expect(xhr.sent).toHaveLength(0);
  });

  it('shows the upload progress, then the new lesson in the list', async () => {
    const { xhr } = setup(
      { 'POST /videos/audio': [json(201, NEW_LESSON)], 'GET /videos': [json(200, []), json(200, [NEW_LESSON])] },
      true,
    );
    const user = userEvent.setup();
    const input = await openAudioTab(user);
    await user.upload(input, audioFile());
    await user.click(screen.getByRole('button', { name: 'Tải lên' }));
    const bar = await screen.findByRole('progressbar');
    await waitFor(() => expect(bar).toHaveAttribute('value', '50'));
    expect(screen.getByText('Đang tải lên… 50%')).toBeInTheDocument();
    expect(xhr.sent).toHaveLength(1);
    expect(xhr.sent[0]?.url).toBe('/api/videos/audio');
    expect(xhr.sent[0]?.headers.Authorization).toBe('Bearer tok');
    expect((xhr.sent[0]?.body.get('file') as File).name).toBe('Episode 12.mp3');

    xhr.release();
    expect(await screen.findByRole('status')).toHaveTextContent('Đã tải lên.');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(await screen.findByText('Episode 12')).toBeInTheDocument();
  });

  it.each([
    [codedProblem(409, 'quota_reached', { quota: 2 }), 'Bạn chỉ thêm được 2 bài mới mỗi ngày.'],
    [codedProblem(409, 'duplicate_audio', { videoId: 'x' }), 'Bạn đã có bài học từ audio này.'],
    [codedProblem(503, 'upload_unavailable'), 'Hiện chưa thể tải lên. Vui lòng thử lại sau.'],
    [codedProblem(503, 'audio_store_not_configured'), 'Hiện chưa thể tải lên. Vui lòng thử lại sau.'],
    [codedProblem(413, 'file_too_large'), 'File này lớn hơn 50 MB.'],
    [codedProblem(422, 'not_audio'), 'Đây không phải file audio được hỗ trợ.'],
    [codedProblem(409, 'upload_in_progress'), 'Bạn đang tải lên một file khác. Hãy chờ file đó xong.'],
    [codedProblem(503, 'upload_busy'), 'Máy chủ đang bận. Hãy thử lại sau ít phút.'],
  ])('shows the ui-text message of an api refusal (%#)', async (response, text) => {
    setup({ 'POST /videos/audio': [response] });
    const user = userEvent.setup();
    const input = await openAudioTab(user);
    await user.upload(input, audioFile());
    await user.click(screen.getByRole('button', { name: 'Tải lên' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('can cancel an upload in flight', async () => {
    const { fetch } = setup({ 'POST /videos/audio': [json(201, NEW_LESSON)] }, true);
    const user = userEvent.setup();
    const input = await openAudioTab(user);
    await user.upload(input, audioFile());
    await user.click(screen.getByRole('button', { name: 'Tải lên' }));
    await screen.findByRole('progressbar');
    await user.click(screen.getByRole('button', { name: 'Hủy tải lên' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã hủy tải lên.');
    expect(fetch.mock.calls.some(([u]) => u === '/api/videos/audio')).toBe(false);
  });
});
