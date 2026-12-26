// Spec 008 (T023, T025): the Shadowing tab on the lesson page.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lesson, Quiz } from '../../api';
import { installFakeRecorder } from '../../test/fakeRecorder';
import { installMatchMedia } from '../../test/matchMedia';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';
import { recordingStore } from './deviceStore';

vi.mock('./deviceStore', async () => {
  const { memoryRecordingStore } = await import('../../test/memoryRecordingStore');
  return { recordingStore: memoryRecordingStore() };
});

/** A video whose position moves while it "plays". */
const fakePlayer = vi.hoisted(() => {
  let base = 0;
  let since: number | null = null;
  const time = () => (since === null ? base : base + (Date.now() - since) / 1000);
  return {
    seekTo(s: number) {
      base = s;
      if (since !== null) since = Date.now();
    },
    playVideo() {
      since ??= Date.now();
    },
    pauseVideo() {
      base = time();
      since = null;
    },
    getCurrentTime: time,
    setPlaybackRate() {},
    getAvailablePlaybackRates: () => [0.5, 0.75, 1, 2],
    destroy() {},
    reset() {
      base = 0;
      since = null;
    },
  };
});
vi.mock('../../player/youtube', () => ({ createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)) }));

const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
const S1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const TOKEN = `h.${btoa(JSON.stringify({ sub: 'ann' }))}.s`;
const SHADOWING_TAB = /Shadowing$/;

const lesson: Lesson = {
  video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready' },
  segments: [
    { id: S1, idx: 0, start: 1, end: 2.5, text: 'Hello their.', editedText: 'Hello there.', translationVi: null, lowConfidenceWordIdx: [], properNouns: [], vocab: [] },
  ],
  progress: { currentSegmentIdx: 0, openAttempt: null },
  segmentStatus: [{ segmentId: S1, status: 'none' }],
  config: { player: { padMs: 200, minRangeS: 0.5 } },
};

const quiz = (state: Quiz['state'], lastTab: Quiz['lastTab'] = null): Quiz => ({
  lesson: { videoId: VIDEO, title: 'Small talk', source: 'youtube', youtubeId: 'abcdefghijk', durationS: 90, level: 'B1', levelIsEstimate: false },
  state,
  canRecreate: false,
  lastTab,
  hasDictationProgress: true,
  limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
  questions: state === 'ready' ? [{ id: 'eeeeeeee-0000-4000-8000-000000000001', type: 'main', text: 'About what?', options: ['A', 'B', 'C'] }] : [],
  openTry: null,
  results: { first: null, latest: null },
});

const backend = (answer: Response = json(200, quiz('off'))) =>
  mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: TOKEN })],
    [`GET /videos/${VIDEO}/quiz`]: [answer],
    [`GET /videos/${VIDEO}/lesson`]: [json(200, lesson)],
    [`PUT /videos/${VIDEO}/tab`]: [noContent()],
    'GET /me/settings': [json(200, { locale: 'vi', name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 } })],
    'POST /activity': [noContent()],
    'POST /sessions': [json(201, { id: 'ses-1' })],
    'POST /attempts': [problem(500, 'no')],
  });

const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent);
const tab = (name: RegExp | string) => screen.getByRole('tab', { name });
const button = (name: string) => screen.getByRole('button', { name });
const savedTabs = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls
    .filter(([u]) => u === `/api/videos/${VIDEO}/tab`)
    .map(([, init]) => (JSON.parse(String(init.body)) as { tab: string }).tab);

describe('the Shadowing tab', () => {
  let media: ReturnType<typeof installFakeRecorder>;

  beforeEach(async () => {
    installMatchMedia({ width: 1440, finePointer: true });
    media = installFakeRecorder();
    fakePlayer.reset();
    URL.createObjectURL = vi.fn(() => 'blob:take');
    URL.revokeObjectURL = vi.fn();
    for (const videoId of [VIDEO]) for (const m of await recordingStore.find('ann', videoId)) await recordingStore.remove(m);
  });
  afterEach(() => {
    installMatchMedia.restore();
    media.restore();
  });

  async function openShadowing(answer?: Response) {
    const fetch = backend(answer);
    const view = renderApp(`/videos/${VIDEO}?tab=shadowing`, fetch);
    await screen.findByRole('button', { name: 'Hiện transcript' });
    return { ...view, fetch };
  }
  /** Presses "Ghi" and waits until the video moved and the recorder runs. */
  async function record(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(button('Ghi')).toBeEnabled());
    await user.click(button('Ghi'));
    await screen.findByText('● Đang ghi', {}, { timeout: 3000 });
  }
  const part = () => act(async () => media.last().part());

  it('is the third tab with the quiz on and the second with the quiz off (FR-015)', async () => {
    const first = renderApp(`/videos/${VIDEO}`, backend(json(200, quiz('ready'))));
    await screen.findByRole('tablist');
    expect(tabNames()).toEqual(['1 · Nghe hiểu', '2 · Nghe chép', '3 · Shadowing']);
    first.unmount();

    renderApp(`/videos/${VIDEO}`, backend());
    await screen.findByRole('tablist');
    expect(tabNames()).toEqual(['1 · Nghe chép', '2 · Shadowing']);
    expect(tab(/Nghe chép/)).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the start position, the headphones hint and no transcript (FR-002, FR-006, FR-007)', async () => {
    const { fetch } = await openShadowing();
    expect(screen.getByText('Nên đeo tai nghe để kết quả chính xác hơn')).toBeInTheDocument();
    const start = screen.getByRole('slider', { name: 'Vị trí bắt đầu' });
    expect(start).toHaveValue('0');
    expect(start).toHaveAttribute('max', '90');
    expect(screen.queryByRole('list', { name: 'Transcript' })).not.toBeInTheDocument();
    expect(fetch.mock.calls.filter(([u]) => u === `/api/videos/${VIDEO}/lesson`)).toHaveLength(0);
    await userEvent.setup().click(button('Hiện transcript'));
    const list = await screen.findByRole('list', { name: 'Transcript' });
    // the learner's own correction is shown
    expect(within(list).getByRole('listitem')).toHaveTextContent('Hello there.');
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['shadowing']));
  });

  it('opens on the tab used last (FR-015)', async () => {
    renderApp(`/videos/${VIDEO}`, backend(json(200, quiz('off', 'shadowing'))));
    await screen.findByRole('button', { name: 'Hiện transcript' });
    expect(tab(SHADOWING_TAB)).toHaveAttribute('aria-selected', 'true');
  });

  it('records, pauses, resumes, stops and keeps the recording (FR-003, FR-004, FR-008)', async () => {
    const user = userEvent.setup();
    await openShadowing();
    await record(user);
    expect(screen.getByRole('slider', { name: 'Vị trí bắt đầu' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Tốc độ' })).toBeDisabled();
    await part();
    await user.click(button('Tạm dừng'));
    expect(screen.getByText('❚❚ Đã tạm dừng')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Tốc độ' })).toBeEnabled();
    expect(media.last().state).toBe('paused');
    await user.click(button('Tiếp tục'));
    await screen.findByText('● Đang ghi', {}, { timeout: 3000 });
    await user.click(button('Dừng'));
    const saved = await screen.findByRole('region', { name: 'Bản ghi' });
    expect(saved).toHaveTextContent(/Bản ghi dài 0:0\d · đoạn 0:00–0:0\d/);
    await waitFor(() => expect(saved.querySelector('audio')).toHaveAttribute('src', 'blob:take'));
    expect(screen.queryByRole('button', { name: 'Ghi' })).not.toBeInTheDocument();
  });

  it('asks before recording again and before deleting (FR-008)', async () => {
    const user = userEvent.setup();
    await openShadowing();
    await record(user);
    await user.click(button('Dừng'));
    await screen.findByRole('region', { name: 'Bản ghi' });

    await user.click(button('Ghi lại'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Bản ghi cũ của bài này sẽ bị thay.');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Không' }));
    expect(media.recorders).toHaveLength(1);

    await user.click(button('Xóa'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Xóa bản ghi này? Không khôi phục được.');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Bản ghi' })).not.toBeInTheDocument());
    expect(await recordingStore.find('ann', VIDEO)).toEqual([]);
  });

  it('pauses the recording when another tab of the lesson is opened', async () => {
    const user = userEvent.setup();
    await openShadowing();
    await record(user);
    await user.click(tab(/Nghe chép/));
    await waitFor(() => expect(media.last().state).toBe('paused'));
    await user.click(tab(SHADOWING_TAB));
    expect(screen.getByText('❚❚ Đã tạm dừng')).toBeInTheDocument();
  });

  it('keeps the old page on a phone when the quiz is off', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    renderApp(`/videos/${VIDEO}?tab=shadowing`, backend());
    expect(await screen.findByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('shows no player and no recording for a lesson that can no longer be opened (FR-012)', async () => {
    await recordingStore.create({
      userId: 'ann',
      videoId: VIDEO,
      recordingId: 'r1',
      status: 'done',
      mimeType: 'audio/webm',
      startS: 0,
      endS: 5,
      recordedMs: 5000,
      marks: [],
      createdAt: '2026-12-25T00:00:00Z',
    });
    const gone = mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: TOKEN })] });
    renderApp(`/videos/${VIDEO}?tab=shadowing`, gone);
    expect(await screen.findByText('Không tìm thấy bài học này.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Bản ghi' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ghi' })).not.toBeInTheDocument();
  });

  it('says what to do when the microphone is refused', async () => {
    media.getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await openShadowing();
    await waitFor(() => expect(button('Ghi')).toBeEnabled());
    await userEvent.setup().click(button('Ghi'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy cho phép micro trong trình duyệt');
  });

  it('asks for a computer on a phone, without touching the microphone (FR-014)', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const fetch = backend(json(200, quiz('ready')));
    renderApp(`/videos/${VIDEO}?tab=shadowing`, fetch);
    expect(await screen.findByRole('heading', { name: 'Hãy dùng máy tính để luyện shadowing' })).toBeInTheDocument();
    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(savedTabs(fetch)).toEqual([]);
  });
});
