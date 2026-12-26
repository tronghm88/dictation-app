// Spec 007 T050 and T049: the two tabs of the lesson page, and dictation staying as it was.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lesson, Quiz } from '../../api';
import { installMatchMedia } from '../../test/matchMedia';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

const fakePlayer = vi.hoisted(() => ({
  calls: [] as string[],
  time: 0,
  seekTo(s: number) {
    this.calls.push(`seek ${s.toFixed(2)}`);
    this.time = s;
  },
  playVideo() {
    this.calls.push('play');
  },
  pauseVideo() {
    this.calls.push('pause');
  },
  getCurrentTime() {
    return this.time;
  },
  setPlaybackRate(r: number) {
    this.calls.push(`rate ${r}`);
  },
  getAvailablePlaybackRates() {
    return [0.5, 0.75, 1, 2];
  },
  destroy() {},
}));

vi.mock('../../player/youtube', () => ({ createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)) }));

const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
const S1 = 'bbbbbbbb-0000-4000-8000-000000000001';

const lesson: Lesson = {
  video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready' },
  segments: [
    { id: S1, idx: 0, start: 1, end: 2.5, text: 'Hello there.', editedText: null, translationVi: null, lowConfidenceWordIdx: [], properNouns: [], vocab: [] },
  ],
  progress: { currentSegmentIdx: 0, openAttempt: null },
  segmentStatus: [{ segmentId: S1, status: 'none' }],
  config: { player: { padMs: 200, minRangeS: 0.5 } },
};

const quiz = (state: Quiz['state']): Quiz => ({
  lesson: { videoId: VIDEO, title: 'Small talk', source: 'youtube', youtubeId: 'abcdefghijk', durationS: 60, level: 'B1', levelIsEstimate: false },
  state,
  canRecreate: false,
  lastTab: null,
  // Dictation is the default tab of these tests (FR-032).
  hasDictationProgress: true,
  limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
  questions: state === 'ready' ? [{ id: 'eeeeeeee-0000-4000-8000-000000000001', type: 'main', text: 'About what?', options: ['A', 'B', 'C'] }] : [],
  openTry: null,
  results: { first: null, latest: null },
});

function backend(quizAnswer: () => Response, extra: Parameters<typeof mockBackend>[0] = {}) {
  return mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    [`GET /videos/${VIDEO}/quiz`]: quizAnswer,
    [`GET /videos/${VIDEO}/lesson`]: [json(200, lesson)],
    'POST /sessions': [json(201, { id: 'ses-1' })],
    'POST /attempts': [json(201, { id: 'att-1', segmentId: S1, status: 'in_progress', replaysFull: 0, replaysPartial: 0, submits: 0, hintLevel: 0, revealedWordIdx: [] })],
    'PATCH /attempts/att-1': [noContent()],
    'POST /activity': [noContent()],
    ...extra,
  });
}

const answerBox = () => screen.getByRole('textbox', { name: 'Câu bạn nghe được' });
const lessonCalls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.filter(([u]) => u === `/api/videos/${VIDEO}/lesson`);
const tab = (name: string) => screen.getByRole('tab', { name });
const QUIZ_TAB = '1 · Nghe hiểu';
const DICTATION_TAB = '2 · Nghe chép';

async function ready() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nghe lại câu' })).toBeEnabled());
}

beforeEach(() => {
  installMatchMedia({ width: 1440, finePointer: true });
  fakePlayer.calls = [];
});
afterEach(() => installMatchMedia.restore());

describe('quiz off or not readable: the page as before', () => {
  it.each([
    ['the api has no quiz route', () => problem(404, 'Not found')],
    ['the quiz read fails', () => problem(500, 'down')],
  ])('%s: no tabs, dictation as today', async (_name, answer) => {
    const fetch = backend(answer);
    renderApp(`/videos/${VIDEO}`, fetch);
    await ready();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Small talk' }).closest('header')).toContainElement(
      screen.getByRole('link', { name: '← Danh sách bài' }),
    );
    expect(lessonCalls(fetch)).toHaveLength(1);
  });

  it('offers to retry on a phone when the quiz read fails', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const user = userEvent.setup();
    let n = 0;
    renderApp(`/videos/${VIDEO}`, backend(() => (n++ === 0 ? problem(500, 'down') : json(200, quiz('ready')))));
    await user.click(await screen.findByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('tablist')).toBeInTheDocument();
  });
});

describe('dictation never waits for the quiz (constitution VI)', () => {
  /** A quiz read that answers only when the test says so. */
  function slowQuiz() {
    let answer: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const fetch = backend(() => pending as unknown as Response);
    return { fetch, answer: () => act(async () => answer(json(200, { ...quiz('ready'), hasDictationProgress: false }))) };
  }

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  /** Opens the lesson and waits for the page to be built, so that its 3 s start now. */
  async function openSlow(fetch: ReturnType<typeof mockBackend>) {
    renderApp(`/videos/${VIDEO}`, fetch);
    await screen.findByText('Đang tải bài học…');
  }

  it('shows the page as before when the quiz read takes more than 3 s', async () => {
    const { fetch } = slowQuiz();
    await openSlow(fetch);
    await wait(2500);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await wait(1000);
    await ready();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Small talk' })).toBeInTheDocument();
  });

  it('does not change the view under a learner who has started typing', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { fetch, answer } = slowQuiz();
    await openSlow(fetch);
    await wait(3500);
    await ready();
    await user.type(answerBox(), 'hel');
    const box = answerBox();
    await answer();
    await wait(100);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(answerBox()).toBe(box);
    expect(box).toHaveValue('hel');
    expect(box).toHaveFocus();
  });

  it('adds the tabs to an untouched page without leaving or rebuilding dictation', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { fetch, answer } = slowQuiz();
    const saved = () => fetch.mock.calls.filter(([u]) => u === `/api/videos/${VIDEO}/tab`);
    await openSlow(fetch);
    await wait(3500);
    await ready();
    const box = answerBox();
    await answer();
    await wait(100);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    // Nothing was practised, so the quiz would be the default: a late answer does not switch.
    expect(tab(DICTATION_TAB)).toHaveAttribute('aria-selected', 'true');
    expect(answerBox()).toBe(box);
    expect(screen.getAllByRole('heading', { level: 1, name: 'Small talk' })).toHaveLength(1);
    expect(lessonCalls(fetch)).toHaveLength(1);
    // Dictation was not the learner's choice: the quiz is still suggested next time (FR-032).
    expect(saved()).toHaveLength(0);
    await user.click(tab(QUIZ_TAB));
    await wait(100);
    expect(saved()).toHaveLength(1);
  });
});

// With the quiz off there are tabs too (spec 008 FR-015): see `ShadowingPanel.test.tsx`.
describe('the tabs', () => {
  it('opens on dictation on desktop, under the title, the level and the back link', async () => {
    const fetch = backend(() => json(200, quiz('ready')));
    renderApp(`/videos/${VIDEO}`, fetch);
    await ready();
    expect(tab(DICTATION_TAB)).toHaveAttribute('aria-selected', 'true');
    expect(tab(QUIZ_TAB)).toHaveAttribute('aria-selected', 'false');
    const titles = screen.getAllByRole('heading', { level: 1, name: 'Small talk' });
    expect(titles).toHaveLength(1);
    const header = titles[0]!.closest('header')!;
    expect(within(header).getByText('Trình độ B1')).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: '← Danh sách bài' })).toBeInTheDocument();
    expect(header.compareDocumentPosition(screen.getByRole('tablist')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The quiz panel is not built until its tab is opened.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(lessonCalls(fetch)).toHaveLength(1);
  });

  it('?tab=quiz opens the quiz and does not load the transcript', async () => {
    const fetch = backend(() => json(200, quiz('ready')));
    renderApp(`/videos/${VIDEO}?tab=quiz`, fetch);
    expect(await screen.findByRole('radio', { name: 'A' })).toBeInTheDocument();
    expect(tab(QUIZ_TAB)).toHaveAttribute('aria-selected', 'true');
    expect(lessonCalls(fetch)).toHaveLength(0);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('moves between the tabs with the arrow, Home and End keys and opens with Enter', async () => {
    const user = userEvent.setup();
    const { router } = renderApp(`/videos/${VIDEO}?tab=quiz`, backend(() => json(200, quiz('ready'))));
    await screen.findByRole('radio', { name: 'A' });
    tab(QUIZ_TAB).focus();
    expect(tab(DICTATION_TAB)).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{ArrowRight}');
    expect(tab(DICTATION_TAB)).toHaveFocus();
    expect(tab(QUIZ_TAB)).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(tab(QUIZ_TAB)).toHaveFocus();
    await user.keyboard('{End}');
    expect(tab('3 · Shadowing')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tab(DICTATION_TAB)).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(tab(DICTATION_TAB)).toHaveAttribute('aria-selected', 'true');
    expect(router.state.location.search).toBe('?tab=dictation');
    await ready();
  });

  it('turns dictation shortcuts, focus and playback off while the quiz tab is open and keeps the text', async () => {
    const user = userEvent.setup();
    renderApp(`/videos/${VIDEO}`, backend(() => json(200, quiz('ready'))));
    await ready();
    await user.type(answerBox(), 'hello');
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    fakePlayer.calls = [];
    await user.click(tab(QUIZ_TAB));
    expect(fakePlayer.calls).toContain('pause');
    await screen.findByRole('radio', { name: 'A' });
    fakePlayer.calls = [];
    await user.keyboard('{Tab}');
    await user.keyboard('{Alt>}r{/Alt}');
    expect(fakePlayer.calls).not.toContain('play');
    await user.click(tab(DICTATION_TAB));
    expect(answerBox()).toHaveValue('hello');
    expect(answerBox()).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(fakePlayer.calls).toContain('play');
  });
});
