import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lesson, Quiz } from '../../api';
import { installMatchMedia } from '../../test/matchMedia';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

/** Fake YouTube player shared with the mocked module below. */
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
  setSource() {},
}));

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)),
}));

// Audio lessons (spec 002 US2): the same fake behind the audio adapter.
vi.mock('../../player/audio', () => ({
  createAudioPlayer: vi.fn(() => fakePlayer),
}));

const { createYouTubePlayer } = await import('../../player/youtube');
const { createAudioPlayer } = await import('../../player/audio');

const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
const S1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const S2 = 'bbbbbbbb-0000-4000-8000-000000000002';

const lesson = (over: Partial<Lesson> = {}): Lesson => ({
  video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready' },
  segments: [
    {
      id: S1,
      idx: 0,
      start: 1,
      end: 2.5,
      text: 'I am 20 years old.',
      editedText: null,
      translationVi: 'Tôi 20 tuổi.',
      lowConfidenceWordIdx: [4],
      properNouns: [],
      vocab: [],
    },
    {
      id: S2,
      idx: 1,
      start: 3,
      end: 5,
      text: 'She sells sea shells.',
      editedText: null,
      translationVi: null,
      lowConfidenceWordIdx: [],
      properNouns: [],
      vocab: [],
    },
  ],
  progress: { currentSegmentIdx: 0, openAttempt: null },
  segmentStatus: [
    { segmentId: S1, status: 'none' },
    { segmentId: S2, status: 'none' },
  ],
  config: { player: { padMs: 200, minRangeS: 0.5 } },
  ...over,
});

const attempt = {
  id: 'att-1',
  segmentId: S1,
  status: 'in_progress' as const,
  replaysFull: 0,
  replaysPartial: 0,
  submits: 0,
  hintLevel: 0,
  revealedWordIdx: [],
};

function backend(extra: Parameters<typeof mockBackend>[0] = {}) {
  return mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    [`GET /videos/${VIDEO}/lesson`]: [json(200, lesson())],
    'POST /sessions': [json(201, { id: 'ses-1' })],
    'POST /sessions/ses-1/end': [noContent()],
    'POST /attempts': [json(201, attempt)],
    'PATCH /attempts/att-1': [noContent()],
    'POST /attempts/att-1/finish': [
      json(200, { score: 100, firstSubmitAccuracy: 1, lessonCompleted: false }),
    ],
    [`PUT /progress/${VIDEO}`]: [noContent()],
    ...extra,
  });
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(([u, init]) => init.method === method && u.replace(/^\/api/, '') === path);

const answerBox = () => screen.getByRole('textbox', { name: 'Câu bạn nghe được' });

async function openLesson(fetch = backend()) {
  const utils = renderApp(`/videos/${VIDEO}`, fetch);
  await screen.findByRole('heading', { level: 1, name: 'Small talk' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nghe lại câu' })).toBeEnabled());
  return { ...utils, fetch };
}

beforeEach(() => {
  installMatchMedia({ width: 1440, finePointer: true });
  fakePlayer.calls = [];
  fakePlayer.time = 0;
  vi.mocked(createYouTubePlayer).mockClear();
  vi.mocked(createAudioPlayer).mockClear();
});

afterEach(() => installMatchMedia.restore());

describe('back link (fast 20261217-223000)', () => {
  const back = () => screen.getByRole('link', { name: '← Danh sách bài' });

  it('goes to "File của tôi" by default', async () => {
    await openLesson();
    expect(back()).toHaveAttribute('href', '/videos');
  });

  it('goes back to the library category the lesson was opened from', async () => {
    const { router } = await openLesson();
    await act(() => router.navigate(`/videos/${VIDEO}`, { state: { from: '/library/none' } }));
    expect(back()).toHaveAttribute('href', '/library/none');
  });
});

describe('LessonPage layout (T075)', () => {
  it('shows the player, controls, time bar, counter, input and shortcut help', async () => {
    await openLesson();
    expect(screen.getByText('Câu 1 / 2')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Tốc độ chính' })).toHaveValue('1');
    expect(screen.getByRole('combobox', { name: 'Tốc độ phụ' })).toHaveValue('0.75');
    expect(
      within(screen.getByRole('combobox', { name: 'Tốc độ chính' })).getAllByRole('option'),
    ).toHaveLength(3);
    expect(screen.getByRole('group', { name: 'Đoạn cần nghe lại' })).toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');
    expect(answerBox()).toHaveValue('');
    expect(screen.getByRole('complementary', { name: 'Phím tắt' })).toHaveTextContent('Shift+Enter');
    // Caption cover band while the sentence is open (H-10).
    expect(screen.getByTestId('caption-cover')).toBeInTheDocument();
    // No translation before completion.
    expect(screen.queryByText('Tôi 20 tuổi.')).not.toBeInTheDocument();
  });

  it('puts every playback control in one row, in order (#20261210-104042)', async () => {
    await openLesson();
    const row = screen.getByRole('toolbar', { name: 'Điều khiển phát' });
    const names = [...row.querySelectorAll('button, select')].map((el) => el.getAttribute('aria-label'));
    expect(names).toEqual([
      'Nghe lại câu',
      'Tốc độ chính',
      'Nghe ở tốc độ phụ',
      'Tốc độ phụ',
      'Câu trước',
      'Câu sau',
      'Chọn lại cả câu',
      'Ẩn video',
    ]);
    // The time bar has no buttons of its own any more.
    const timebar = screen.getByRole('group', { name: 'Đoạn cần nghe lại' });
    expect(within(timebar).queryByRole('button')).toBeNull();
    // It sits in the same row, between the sentence title and the buttons.
    const title = screen.getByRole('heading', { name: 'Câu 1 / 2' });
    expect(timebar.parentElement).toBe(row.parentElement);
    expect(title.parentElement).toBe(row.parentElement);
    expect(title.compareDocumentPosition(timebar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(timebar.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('starts with the shortcut panel collapsed and expands it on click (#20261223-064848)', async () => {
    const user = userEvent.setup();
    await openLesson();
    const help = within(screen.getByTestId('lesson-side')).getByRole('complementary', { name: 'Phím tắt' });
    const toggle = within(help).getByText('Phím tắt');
    const list = help.querySelector('details');
    expect(list).not.toBeNull();
    expect(list).not.toHaveAttribute('open');
    await user.click(toggle);
    expect(list).toHaveAttribute('open');
    await user.click(toggle);
    expect(list).not.toHaveAttribute('open');
  });

  it('shows the sentence list in the right column under the shortcuts (#20261210-104042)', async () => {
    await openLesson();
    const side = screen.getByTestId('lesson-side');
    const help = within(side).getByRole('complementary', { name: 'Phím tắt' });
    const outline = within(side).getByRole('navigation', { name: 'Các câu trong bài' });
    expect(help.compareDocumentPosition(outline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const practice = screen.getByRole('textbox', { name: 'Câu bạn nghe được' });
    expect(practice.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hides the video with a toggle', async () => {
    const user = userEvent.setup();
    await openLesson();
    const toggle = screen.getByRole('button', { name: 'Ẩn video' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Video đang ẩn')).toBeInTheDocument();
  });
});

describe('LessonPage practice (US2)', () => {
  it('plays the sentence with the pad; Tab replays and the first play is not counted', async () => {
    const user = userEvent.setup();
    const { fetch } = await openLesson();
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(fakePlayer.calls).toContain('seek 0.80');
    expect(answerBox()).toHaveFocus();
    await user.keyboard('{Tab}');
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(fakePlayer.calls).toContain('rate 0.75');
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 2 lần / kiểm tra 0 lần');
    expect(answerBox()).toHaveFocus();
    await waitFor(() => expect(calls(fetch, 'POST', '/attempts')).toHaveLength(1));
  });

  it('Tab only replays, from anywhere, and focuses the answer box (#20261223-131105)', async () => {
    const user = userEvent.setup();
    await openLesson();
    screen.getByRole('button', { name: 'Ẩn video' }).focus();
    fakePlayer.calls = [];
    await user.keyboard('{Tab}');
    expect(fakePlayer.calls).toContain('seek 0.80');
    expect(answerBox()).toHaveFocus();
    answerBox().blur();
    fakePlayer.calls = [];
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(fakePlayer.calls).toContain('rate 0.75');
    expect(answerBox()).toHaveFocus();
  });

  it('Tab replays and focuses the read-only box of a correct sentence; Enter moves on (#20261223-131105)', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.type(answerBox(), 'i am twenty years old{Enter}');
    expect(answerBox()).toHaveAttribute('readonly');
    fakePlayer.calls = [];
    await user.keyboard('{Tab}');
    expect(fakePlayer.calls).toContain('seek 0.80');
    expect(answerBox()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/^Câu 2 \//)).toBeInTheDocument();
  });

  it('Tab keeps its normal behaviour inside a form (#20261223-131105)', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.click(screen.getByRole('button', { name: 'Báo đáp án sai' }));
    const form = screen.getByRole('form', { name: 'Báo đáp án sai' });
    const first = form.querySelector<HTMLElement>('input, textarea, button')!;
    first.focus();
    fakePlayer.calls = [];
    await user.keyboard('{Tab}');
    expect(fakePlayer.calls).toEqual([]);
    expect(answerBox()).not.toHaveFocus();
  });

  it('Enter checks; a wrong answer says "Chưa đúng" only; Shift+Enter adds a new line', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.type(answerBox(), 'I am{Shift>}{Enter}{/Shift}21');
    expect(answerBox()).toHaveValue('I am\n21');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Chưa đúng')).toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('kiểm tra 1 lần');
    // Level 0: no word details (H-03).
    expect(screen.queryByText('years')).not.toBeInTheDocument();
  });

  it('asks to type something before checking', async () => {
    const user = userEvent.setup();
    await openLesson();
    answerBox().focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Hãy gõ những gì bạn nghe được trước.')).toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('kiểm tra 0 lần');
  });

  it('a correct answer stays; a second Enter moves on and plays after 1 s (#20261223-105847)', async () => {
    const user = userEvent.setup();
    const { fetch } = await openLesson();
    await user.type(answerBox(), 'i am TWENTY years old!{Enter}');
    await waitFor(() => expect(calls(fetch, 'POST', '/attempts/att-1/finish')).toHaveLength(1));
    // Stays on the sentence so the learner can read the answer and the translation.
    const shown = await screen.findByTestId('sentence-result');
    expect(within(shown).getByText('Tôi 20 tuổi.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1300));
    expect(screen.getByText('Câu 1 / 2')).toBeInTheDocument();
    expect(fakePlayer.calls).not.toContain('seek 2.80');
    expect(screen.getByRole('button', { name: 'Tiếp theo ⏎' })).toHaveFocus();
    // Enter moves on; the previous result is announced.
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Kết quả câu trước' })).toHaveTextContent(
      'Câu 1 chính xác · 100 điểm',
    );
    expect(answerBox()).toHaveValue('');
    expect(answerBox()).toBeEnabled();
    await waitFor(() => expect(calls(fetch, 'PUT', `/progress/${VIDEO}`)).toHaveLength(1));
    expect(JSON.parse(String(calls(fetch, 'PUT', `/progress/${VIDEO}`)[0]?.[1].body))).toEqual({
      currentSegmentIdx: 1,
    });
    // Sentence 2 (3–5 s) plays by itself after about 1 s, as its first (uncounted) play.
    expect(fakePlayer.calls).not.toContain('seek 2.80');
    await waitFor(() => expect(fakePlayer.calls).toContain('seek 2.80'), { timeout: 2000 });
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');

    // The finished sentence keeps its result: translation and faded low-confidence word.
    const outline = screen.getByRole('navigation', { name: 'Các câu trong bài' });
    await user.click(within(within(outline).getAllByRole('listitem')[0]!).getAllByRole('button')[0]!);
    const result = await screen.findByTestId('sentence-result');
    expect(within(result).getByText('Chính xác!')).toBeInTheDocument();
    expect(within(result).getByText('Tôi 20 tuổi.')).toBeInTheDocument();
    expect(within(result).getByText('old.')).toHaveClass(/lowConfidence/);
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
  });

  it('a play by the learner within 1 s replaces the automatic play (#20261210-104042)', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.type(answerBox(), 'i am twenty years old{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Tiếp theo ⏎' }));
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    await new Promise((r) => setTimeout(r, 1300));
    expect(fakePlayer.calls.filter((c) => c === 'seek 2.80')).toHaveLength(1);
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');
  });

  it('a skipped sentence moves on without playing by itself (#20261223-105847)', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    await user.click(await screen.findByRole('button', { name: 'Tiếp theo ⏎' }));
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1300));
    expect(fakePlayer.calls).not.toContain('seek 2.80');
  });

  it('stays on the sentence when the result cannot be saved (#20261210-104042)', async () => {
    const user = userEvent.setup();
    await openLesson(backend({ 'POST /attempts/att-1/finish': [problem(503, 'Down')] }));
    await user.type(answerBox(), 'i am twenty years old{Enter}');
    expect(await screen.findByText('Chính xác!')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Thử lưu lại' })).toBeInTheDocument();
    expect(screen.getByText('Câu 1 / 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp theo ⏎' })).toHaveFocus();
  });

  it('goes to the previous / next sentence with Alt+↑ / Alt+↓', async () => {
    const user = userEvent.setup();
    await openLesson();
    answerBox().focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(await screen.findByText('Câu 1 / 2')).toBeInTheDocument();
  });

  it('skips, then corrects the answer (any number of words) and reports a wrong answer', async () => {
    const user = userEvent.setup();
    const corrected = { ...lesson().segments?.[0], editedText: 'I am twenty years old today.' };
    const { fetch } = await openLesson(
      backend({
        [`PATCH /segments/${S1}`]: [json(200, corrected)],
        [`POST /segments/${S1}/report`]: [noContent()],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(await screen.findByText('Đã bỏ qua')).toBeInTheDocument();
    await waitFor(() => expect(calls(fetch, 'POST', '/attempts/att-1/finish')).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: 'Sửa đáp án' }));
    const field = screen.getByRole('textbox', { name: 'Đáp án đúng' });
    expect(field).toHaveValue('I am 20 years old.');
    await user.clear(field);
    await user.type(field, 'I am twenty years old today.');
    await user.click(screen.getByRole('button', { name: 'Lưu đáp án' }));
    await waitFor(() =>
      expect(JSON.parse(String(calls(fetch, 'PATCH', `/segments/${S1}`)[0]?.[1].body))).toEqual({
        editedText: 'I am twenty years old today.',
      }),
    );
    expect(await screen.findAllByText('I am twenty years old today.')).not.toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Báo đáp án sai' }));
    await user.click(screen.getByRole('radio', { name: 'Gợi ý tên riêng sai' }));
    await user.type(screen.getByRole('textbox', { name: 'Ghi chú (không bắt buộc)' }), 'Iemon');
    await user.click(screen.getByRole('button', { name: 'Gửi báo lỗi' }));
    expect(await screen.findByText('Đã gửi báo lỗi. Cảm ơn bạn!')).toBeInTheDocument();
    expect(JSON.parse(String(calls(fetch, 'POST', `/segments/${S1}/report`)[0]?.[1].body))).toEqual({
      kind: 'wrong_proper_noun',
      note: 'Iemon',
    });
  });

  it('resumes the open attempt: counts restored, input empty (FR-032b)', async () => {
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [
        json(
          200,
          lesson({
            progress: {
              currentSegmentIdx: 1,
              openAttempt: { ...attempt, id: 'att-9', segmentId: S2, replaysFull: 9, submits: 3 },
            },
            segmentStatus: [
              { segmentId: S1, status: 'completed' },
              { segmentId: S2, status: 'in_progress' },
            ],
          }),
        ),
      ],
    });
    await openLesson(fetch);
    expect(screen.getByText('Câu 2 / 2')).toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 9 lần / kiểm tra 3 lần');
    expect(answerBox()).toHaveValue('');
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(0);
  });

  it('shows the saved score of a finished sentence after reload (done card and outline)', async () => {
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [
        json(
          200,
          lesson({
            segmentStatus: [
              { segmentId: S1, status: 'completed' },
              { segmentId: S2, status: 'none' },
            ],
            segmentScore: [88, null],
          }),
        ),
      ],
    });
    await openLesson(fetch);
    const result = screen.getByTestId('sentence-result');
    expect(within(result).getByText('Chính xác!')).toBeInTheDocument();
    expect(within(result).getByText('88')).toBeInTheDocument();
    const outline = screen.getByRole('navigation', { name: 'Các câu trong bài' });
    expect(within(outline).getAllByRole('listitem')[0]).toHaveTextContent('88 điểm');
  });

  it('restart lesson calls the api and shows the new pass from the server (FR-032a)', async () => {
    const user = userEvent.setup();
    const finished = lesson({
      progress: { currentSegmentIdx: 1, openAttempt: null },
      segmentStatus: [
        { segmentId: S1, status: 'completed' },
        { segmentId: S2, status: 'skipped' },
      ],
      segmentScore: [88, 0],
    });
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [
        json(200, finished),
        json(200, lesson({ segmentScore: [null, null] })),
      ],
      [`POST /videos/${VIDEO}/restart`]: [noContent()],
    });
    await openLesson(fetch);
    expect(screen.getByText('Câu 2 / 2')).toBeInTheDocument();
    const outline = () => screen.getByRole('navigation', { name: 'Các câu trong bài' });
    expect(within(outline()).getByRole('heading')).toHaveTextContent('Các câu (2/2)');

    await user.click(screen.getByRole('button', { name: 'Bắt đầu lại bài học' }));
    expect(await screen.findByText('Câu 1 / 2')).toBeInTheDocument();
    expect(calls(fetch, 'POST', `/videos/${VIDEO}/restart`)).toHaveLength(1);
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(2);
    await waitFor(() => expect(within(outline()).getByRole('heading')).toHaveTextContent('Các câu (0/2)'));
    expect(within(outline()).queryByText(/điểm/)).not.toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');
    expect(answerBox()).toBeEnabled();
    // The server already moved the lesson to sentence 1.
    expect(calls(fetch, 'PUT', `/progress/${VIDEO}`)).toHaveLength(0);
  });

  it('keeps the lesson and shows a message when restart fails', async () => {
    const user = userEvent.setup();
    const finished = lesson({
      segmentStatus: [
        { segmentId: S1, status: 'completed' },
        { segmentId: S2, status: 'completed' },
      ],
      segmentScore: [88, 91],
    });
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, finished)],
      [`POST /videos/${VIDEO}/restart`]: [problem(503, 'Down')],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Bắt đầu lại bài học' }));
    expect(await screen.findByText('Không bắt đầu lại được bài học. Hãy thử lại.')).toBeInTheDocument();
    const outline = screen.getByRole('navigation', { name: 'Các câu trong bài' });
    expect(within(outline).getByRole('heading')).toHaveTextContent('Các câu (2/2)');
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(1);
  });

  it('plays the selected time range with Alt+R (FR-023)', async () => {
    const user = userEvent.setup();
    await openLesson();
    screen.getByRole('slider', { name: 'Bắt đầu đoạn' }).focus();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await user.keyboard('{Alt>}r{/Alt}');
    expect(fakePlayer.calls).toContain('seek 1.30');
  });

  it('Alt+2 picks seconds 2–4 and plays them; Alt+0 resets (#20261223-104558)', async () => {
    const user = userEvent.setup();
    const long = lesson();
    const first = long.segments?.[0];
    if (!first) throw new Error('fixture');
    await openLesson(
      backend({ [`GET /videos/${VIDEO}/lesson`]: [json(200, { ...long, segments: [{ ...first, end: 8 }, ...(long.segments ?? []).slice(1)] })] }),
    );
    const startHandle = () => screen.getByRole('slider', { name: 'Bắt đầu đoạn' });
    const endHandle = () => screen.getByRole('slider', { name: 'Kết thúc đoạn' });
    const reset = () => screen.getByRole('button', { name: 'Chọn lại cả câu' });
    answerBox().focus();
    fakePlayer.calls = [];
    await user.keyboard('{Alt>}2{/Alt}');
    expect(startHandle()).toHaveAttribute('aria-valuenow', '2');
    expect(endHandle()).toHaveAttribute('aria-valuenow', '4');
    expect(reset()).toHaveAttribute('data-active', 'true');
    // Sentence starts at 1 s: the range starts at 3 s, minus the 0.2 s pad.
    expect(fakePlayer.calls).toContain('seek 2.80');
    expect(answerBox()).toHaveValue('');
    // A part past the end does nothing.
    fakePlayer.calls = [];
    await user.keyboard('{Alt>}5{/Alt}');
    expect(fakePlayer.calls).toEqual([]);
    expect(startHandle()).toHaveAttribute('aria-valuenow', '2');
    // Range plays do not count toward the hint ladder.
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');

    await user.keyboard('{Alt>}0{/Alt}');
    expect(startHandle()).toHaveAttribute('aria-valuenow', '0');
    expect(endHandle()).toHaveAttribute('aria-valuenow', '7');
    expect(reset()).toHaveAttribute('data-active', 'false');
  });

  it('plays at the primary and the secondary speed (#20261210-104042)', async () => {
    const user = userEvent.setup();
    await openLesson();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tốc độ chính' }), '0.75');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tốc độ phụ' }), '0.5');
    fakePlayer.calls = [];
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(fakePlayer.calls).toContain('rate 0.75');
    fakePlayer.calls = [];
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(fakePlayer.calls).toContain('rate 0.5');
    fakePlayer.calls = [];
    await user.click(screen.getByRole('button', { name: 'Nghe ở tốc độ phụ' }));
    expect(fakePlayer.calls).toContain('rate 0.5');
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 2 lần / kiểm tra 0 lần');
  });

  it('range mode: a narrowed range is played by play and Tab and is reset by one button (#20261210-104042)', async () => {
    const user = userEvent.setup();
    await openLesson();
    const reset = () => screen.getByRole('button', { name: 'Chọn lại cả câu' });
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' })); // first play: not counted
    expect(reset()).toBeDisabled();
    expect(reset()).toHaveAttribute('data-active', 'false');

    screen.getByRole('slider', { name: 'Bắt đầu đoạn' }).focus();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(reset()).toBeEnabled();
    expect(reset()).toHaveAttribute('data-active', 'true');
    fakePlayer.calls = [];
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(fakePlayer.calls).toContain('seek 1.30');
    answerBox().focus();
    fakePlayer.calls = [];
    await user.keyboard('{Tab}');
    expect(fakePlayer.calls).toContain('seek 1.30');
    // Range plays do not count toward the hint ladder.
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');

    await user.click(reset());
    expect(screen.getByRole('slider', { name: 'Bắt đầu đoạn' })).toHaveAttribute('aria-valuenow', '0');
    expect(reset()).toHaveAttribute('data-active', 'false');
    fakePlayer.calls = [];
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(fakePlayer.calls).toContain('seek 0.80');
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 1 lần / kiểm tra 0 lần');
  });
});

describe('LessonPage states', () => {
  it('shows a message when the video is not ready (409)', async () => {
    const fetch = backend({ [`GET /videos/${VIDEO}/lesson`]: [problem(409, 'Not ready')] });
    renderApp(`/videos/${VIDEO}`, fetch);
    expect(await screen.findByText('Video này chưa sẵn sàng để luyện.')).toBeInTheDocument();
  });

  it('shows a message when the lesson does not exist (404)', async () => {
    const fetch = backend({ [`GET /videos/${VIDEO}/lesson`]: [problem(404, 'Not found')] });
    renderApp(`/videos/${VIDEO}`, fetch);
    expect(await screen.findByText('Không tìm thấy bài học này.')).toBeInTheDocument();
  });

  it('shows the desktop-only screen on a phone and loads nothing (FR-082)', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const fetch = backend();
    renderApp(`/videos/${VIDEO}`, fetch);
    expect(
      await screen.findByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(0);
  });
});

describe('LessonPage vocabulary (US4, T100)', () => {
  const V1 = 'cccccccc-0000-4000-8000-000000000001';
  const V2 = 'cccccccc-0000-4000-8000-000000000002';
  const withVocab = () =>
    lesson({
      segments: (lesson().segments ?? []).map((s, i) => ({
        ...s,
        vocab: [
          i === 0
            ? {
                id: V1,
                type: 'word' as const,
                text: 'years',
                pos: 'noun',
                meaningEn: 'units of time',
                meaningVi: 'năm',
                cefr: 'A1' as const,
              }
            : {
                id: V2,
                type: 'word' as const,
                text: 'shells',
                pos: 'noun',
                meaningEn: 'hard covers',
                meaningVi: 'vỏ sò',
                cefr: 'A2' as const,
              },
        ],
      })),
    });
  const vocabBackend = () =>
    backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, withVocab())],
      'GET /notebook': [json(200, [])],
    });

  it('shows the vocabulary only after the sentence is skipped (FR-052)', async () => {
    const user = userEvent.setup();
    await openLesson(vocabBackend());
    expect(screen.queryByText('units of time')).not.toBeInTheDocument();
    expect(screen.queryByTestId('vocab-panel')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    const panel = await screen.findByTestId('vocab-panel');
    expect(within(panel).getByText('units of time')).toBeInTheDocument();
    expect(within(panel).getByText('năm')).toBeInTheDocument();
    expect(panel).toHaveAttribute('open');
    // The vocabulary of the next sentence is not shown.
    expect(screen.queryByText('vỏ sò')).not.toBeInTheDocument();
  });

  it('after "Sửa đáp án" shows the vocabulary the server sent back, without a reload', async () => {
    const user = userEvent.setup();
    const first = withVocab().segments?.[0];
    const corrected = { ...first, editedText: 'I am young.', vocab: [] };
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, withVocab())],
      'GET /notebook': [json(200, [])],
      [`PATCH /segments/${S1}`]: [json(200, corrected)],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(
      await within(await screen.findByTestId('vocab-panel')).findByText('units of time'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sửa đáp án' }));
    const field = screen.getByRole('textbox', { name: 'Đáp án đúng' });
    await user.clear(field);
    await user.type(field, 'I am young.');
    await user.click(screen.getByRole('button', { name: 'Lưu đáp án' }));

    await waitFor(() => expect(screen.queryByText('units of time')).not.toBeInTheDocument());
  });

  it('after a correct answer moves on, keeps the vocabulary of the sentence just finished', async () => {
    const user = userEvent.setup();
    await openLesson(vocabBackend());
    await user.type(answerBox(), 'i am twenty years old{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Tiếp theo ⏎' }));
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    const panel = await screen.findByTestId('vocab-panel');
    expect(panel).not.toHaveAttribute('open');
    expect(within(panel).getByText(/Từ vựng câu 1 vừa xong/)).toBeInTheDocument();
    expect(within(panel).getByText('units of time')).toBeInTheDocument();
    expect(within(panel).getByTestId('vocab-sentence')).toHaveTextContent('I am 20 years old.');
    expect(screen.queryByText('vỏ sò')).not.toBeInTheDocument();
    // Moving to another sentence closes it.
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(await screen.findByText('Câu 1 / 2')).toBeInTheDocument();
    expect(within(screen.getByTestId('vocab-panel')).queryByText(/vừa xong/)).not.toBeInTheDocument();
  });
});

describe('LessonPage audio lesson (spec 002 US2, T043)', () => {
  const audioLesson = () =>
    lesson({ video: { id: VIDEO, source: 'audio', youtubeId: null, title: 'Small talk', status: 'ready' } });
  const audioBackend = (extra: Parameters<typeof mockBackend>[0] = {}) =>
    backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, audioLesson())],
      [`GET /videos/${VIDEO}/audio`]: [
        json(200, { url: 'https://store.test/audio/one.m4a', expiresAt: '2026-12-13T10:15:00Z' }),
      ],
      ...extra,
    });

  it('shows the placeholder with the title, loads no YouTube player and no caption cover', async () => {
    const user = userEvent.setup();
    const { fetch } = await openLesson(audioBackend());
    const placeholder = screen.getByTestId('audio-placeholder');
    expect(placeholder.querySelector('img')).toHaveAttribute('src', '/audio-placeholder.svg');
    expect(within(placeholder).getByText('Small talk')).toBeInTheDocument();
    expect(createYouTubePlayer).not.toHaveBeenCalled();
    expect(document.querySelector('script[src*="youtube"]')).toBeNull();
    expect(createAudioPlayer).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      'https://store.test/audio/one.m4a',
      expect.anything(),
    );
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/audio`)).toHaveLength(1);
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();

    // Plays the sentence with the same pad as a video lesson.
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(fakePlayer.calls).toContain('seek 0.80');
  });

  it('"hide video" hides the placeholder', async () => {
    const user = userEvent.setup();
    await openLesson(audioBackend());
    await user.click(screen.getByRole('button', { name: 'Ẩn video' }));
    expect(screen.queryByTestId('audio-placeholder')).not.toBeInTheDocument();
    expect(screen.getByText('Ảnh bài học đang ẩn')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ẩn video' }));
    expect(screen.getByTestId('audio-placeholder')).toBeInTheDocument();
  });

  it('uses audio wording when the audio cannot be played', async () => {
    const fetch = audioBackend({
      [`GET /videos/${VIDEO}/audio`]: [
        json(
          502,
          { type: 'urn:dictation:problem:audio_store_unavailable', status: 502 },
          'application/problem+json',
        ),
      ],
    });
    renderApp(`/videos/${VIDEO}`, fetch);
    expect(await screen.findByText(/Không phát được audio của bài học này/)).toBeInTheDocument();
    expect(screen.queryByText(/Không phát được video này/)).not.toBeInTheDocument();
  });
});

describe('LessonPage library lesson (spec 004 US1, T022)', () => {
  const READ_ONLY = 'Không sửa được câu trong bài thư viện. Hãy dùng "Báo đáp án sai".';
  const libraryLesson = () =>
    lesson({
      video: {
        id: VIDEO,
        youtubeId: 'abcdefghijk',
        title: 'Small talk',
        status: 'ready',
        origin: 'library',
        canCorrect: false,
      },
    });

  it('hides "Sửa đáp án" and shows the read-only hint when canCorrect is false; report still works', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, libraryLesson())],
      [`POST /segments/${S1}/report`]: [noContent()],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(await screen.findByText('Đã bỏ qua')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa đáp án' })).not.toBeInTheDocument();
    expect(screen.getByTestId('library-read-only')).toHaveTextContent(READ_ONLY);

    await user.click(screen.getByRole('button', { name: 'Báo đáp án sai' }));
    await user.click(screen.getByRole('button', { name: 'Gửi báo lỗi' }));
    expect(await screen.findByText('Đã gửi báo lỗi. Cảm ơn bạn!')).toBeInTheDocument();
    expect(calls(fetch, 'PATCH', `/segments/${S1}`)).toHaveLength(0);
  });

  it('keeps "Sửa đáp án" on own lessons (canCorrect true)', async () => {
    const user = userEvent.setup();
    const own = lesson({
      video: {
        id: VIDEO,
        youtubeId: 'abcdefghijk',
        title: 'Small talk',
        status: 'ready',
        origin: 'mine',
        canCorrect: true,
      },
    });
    await openLesson(backend({ [`GET /videos/${VIDEO}/lesson`]: [json(200, own)] }));
    await user.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(await screen.findByRole('button', { name: 'Sửa đáp án' })).toBeInTheDocument();
    expect(screen.queryByTestId('library-read-only')).not.toBeInTheDocument();
  });
});

describe('LessonPage "Sửa bài học" (spec 005 FR-009, T061)', () => {
  const libraryLesson = () =>
    lesson({
      video: {
        id: VIDEO,
        youtubeId: 'abcdefghijk',
        title: 'Small talk',
        status: 'ready',
        origin: 'library',
        canCorrect: false,
      },
    });
  /** The lesson response has no count: the page reads `byVideo` of the reports count. */
  const counts = (open: number) =>
    json(200, { open: open + 5, byVideo: open > 0 ? { [VIDEO]: open, other: 5 } : { other: 5 } });
  const editLink = () => screen.queryByRole('link', { name: /^Sửa bài học/ });

  it('shows moderators the editor link with the open report count in the header', async () => {
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, libraryLesson())],
        'GET /me/role': [json(200, { isModerator: true })],
        'GET /moderation/reports/count': [counts(2)],
      }),
    );
    const link = await screen.findByRole('link', { name: 'Sửa bài học (2 báo cáo)' });
    expect(link).toHaveAttribute('href', `/videos/${VIDEO}/edit`);
    expect(link.closest('header')).not.toBeNull();
  });

  it('shows no badge without open reports', async () => {
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, libraryLesson())],
        'GET /me/role': [json(200, { isModerator: true })],
        'GET /moderation/reports/count': [counts(0)],
      }),
    );
    expect(await screen.findByRole('link', { name: 'Sửa bài học' })).toBeInTheDocument();
    expect(screen.queryByTestId('open-reports')).not.toBeInTheDocument();
  });

  it('shows nothing to a learner who is not a moderator', async () => {
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: [json(200, libraryLesson())],
      'GET /me/role': [json(200, { isModerator: false })],
    });
    await openLesson(fetch);
    await waitFor(() => expect(calls(fetch, 'GET', '/me/role').length).toBeGreaterThan(0));
    expect(editLink()).not.toBeInTheDocument();
  });

  it('shows nothing on own lessons of a moderator', async () => {
    const fetch = backend({ 'GET /me/role': [json(200, { isModerator: true })] });
    await openLesson(fetch);
    await waitFor(() => expect(calls(fetch, 'GET', '/me/role').length).toBeGreaterThan(0));
    expect(editLink()).not.toBeInTheDocument();
  });
});

describe('LessonPage suggest to library (spec 004 US4, T053)', () => {
  const limitsBody = (access: boolean) => ({
    dailyLessonQuota: 1,
    usedToday: 0,
    resetsAt: '2026-12-14T00:00:00+07:00',
    libraryAccess: access,
    libraryEnabled: true,
    maxYoutubeMin: 30,
    maxAudioMb: 50,
    maxAudioMin: 30,
  });
  const own = (over: Record<string, unknown> = {}) =>
    lesson({
      video: {
        id: VIDEO,
        youtubeId: 'abcdefghijk',
        title: 'Small talk',
        status: 'ready',
        origin: 'mine',
        canCorrect: true,
        suggestion: null,
        ...over,
      },
    });
  const ACTION = 'Đề xuất vào thư viện';

  it('suggests an own ready lesson and then shows "Đã đề xuất"', async () => {
    const user = userEvent.setup();
    const { fetch } = await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, own())],
        'GET /me/limits': [json(200, limitsBody(true))],
        [`POST /videos/${VIDEO}/suggest`]: [json(201, { status: 'pending' })],
      }),
    );
    await user.click(await screen.findByRole('button', { name: ACTION }));
    expect(await screen.findByTestId('suggestion-status')).toHaveTextContent('Đã đề xuất');
    expect(screen.queryByRole('button', { name: ACTION })).not.toBeInTheDocument();
    expect(calls(fetch, 'POST', `/videos/${VIDEO}/suggest`)).toHaveLength(1);
  });

  it('is hidden without library access', async () => {
    const { fetch } = await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, own())],
        'GET /me/limits': [json(200, limitsBody(false))],
      }),
    );
    // The layout (library nav item) and this page share the limits query; wait until it loaded.
    await waitFor(() => expect(calls(fetch, 'GET', '/me/limits').length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByRole('button', { name: ACTION })).not.toBeInTheDocument();
  });

  it('is hidden on library lessons and on lessons that are not ready', async () => {
    const lib = lesson({
      video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready', origin: 'library' },
    });
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, lib)],
        'GET /me/limits': [json(200, limitsBody(true))],
      }),
    );
    expect(screen.queryByRole('button', { name: ACTION })).not.toBeInTheDocument();
  });

  it('has no action on a lesson that is not ready (409)', async () => {
    renderApp(
      `/videos/${VIDEO}`,
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [problem(409, 'Not ready')],
        'GET /me/limits': [json(200, limitsBody(true))],
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Video này chưa sẵn sàng để luyện.');
    expect(screen.queryByRole('button', { name: ACTION })).not.toBeInTheDocument();
  });

  it.each([
    ['approved', 'Đã được thêm vào thư viện'],
    ['rejected', 'Không được thêm vào thư viện'],
    ['pending', 'Đã đề xuất'],
  ])('shows the %s state instead of the action', async (status, text) => {
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, own({ suggestion: { status } }))],
        'GET /me/limits': [json(200, limitsBody(true))],
      }),
    );
    expect(screen.getByTestId('suggestion-status')).toHaveTextContent(text);
    expect(screen.queryByRole('button', { name: ACTION })).not.toBeInTheDocument();
  });

  it('shows suggest.duplicate when the video is already in the library', async () => {
    const user = userEvent.setup();
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [json(200, own())],
        'GET /me/limits': [json(200, limitsBody(true))],
        [`POST /videos/${VIDEO}/suggest`]: [codedProblem(409, 'already_in_library')],
      }),
    );
    await user.click(await screen.findByRole('button', { name: ACTION }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Video này đã có trong thư viện.');
  });
});

describe('LessonPage estimated level (spec 004 US7, T080)', () => {
  const estimate = { level: 'B1', confidence: 'medium', reasons: ['Nói chậm, rõ'], hardWords: ['shells'] };

  it('shows the estimated level as a badge under the title on an own lesson (#20261223-064848)', async () => {
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [
          json(
            200,
            lesson({
              video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready', origin: 'mine', levelEstimate: estimate } as Lesson['video'],
            }),
          ),
        ],
      }),
    );
    const badge = screen.getByTestId('level-estimate');
    expect(badge).toHaveTextContent('B1 · AI ước lượng');
    expect(badge).toHaveAccessibleName('Trình độ ước lượng: B1 (AI ước lượng)');
    expect(badge).toHaveAttribute('title', expect.stringContaining('Nói chậm, rõ'));
    // In the page header, after the title; no card in the right column any more.
    const title = screen.getByRole('heading', { level: 1, name: 'Small talk' });
    expect(badge.closest('header')).toBe(title.closest('header'));
    expect(title.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId('lesson-side')).queryByText(/Trình độ ước lượng/)).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Trình độ ước lượng' })).toBeNull();
  });

  it('shows no estimate on a library lesson or without an estimate', async () => {
    await openLesson(
      backend({
        [`GET /videos/${VIDEO}/lesson`]: [
          json(
            200,
            lesson({
              video: { id: VIDEO, youtubeId: 'abcdefghijk', title: 'Small talk', status: 'ready', origin: 'library', levelEstimate: estimate } as Lesson['video'],
            }),
          ),
        ],
      }),
    );
    expect(screen.queryByTestId('level-estimate')).not.toBeInTheDocument();
  });
});

describe('LessonPage removed while open (spec 004 US5, T066)', () => {
  it('goes back to the list with lesson.removed when the next sentence gets 404', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      [`PUT /progress/${VIDEO}`]: [problem(404, 'Not found')],
      'GET /videos': [json(200, [])],
      'GET /me/limits': [problem(404, 'Not found')],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Câu sau' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Luyện nghe' })).toBeInTheDocument();
    expect(screen.getByText('Bài học này đã bị gỡ.')).toBeInTheDocument();
  });

  it('goes back to the list when starting practice gets 404', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      'POST /sessions': [problem(404, 'Not found')],
      'GET /videos': [json(200, [])],
      'GET /me/limits': [problem(404, 'Not found')],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(await screen.findByText('Bài học này đã bị gỡ.')).toBeInTheDocument();
  });

  it('goes back to the list when an attempt call gets 404 video_not_found', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      'POST /attempts': [problem(404, 'Not found')],
      'GET /videos': [json(200, [])],
      'GET /me/limits': [problem(404, 'Not found')],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    expect(await screen.findByText('Bài học này đã bị gỡ.')).toBeInTheDocument();
    expect(screen.queryByText(/Không lưu được tiến độ/)).not.toBeInTheDocument();
  });
});

describe('active study time (001 US7, T132)', () => {
  it('reports the time of practice as dictation when the learner leaves the lesson', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      const { fetch, unmount } = await openLesson(backend({ 'POST /activity': [noContent()] }));
      fireEvent.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
      await screen.findByText('Câu 1 / 2');
      fireEvent.keyDown(answerBox(), { key: 'a' });
      now += 30_000;
      fireEvent.keyDown(answerBox(), { key: 'b' });
      unmount();
      expect(calls(fetch, 'POST', '/activity').map(([, init]) => JSON.parse(String(init.body)) as unknown)).toEqual([
        { activeSeconds: 30, kind: 'dictation' },
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('LessonPage lesson updated while open (spec 005 US6, FR-032, T067)', () => {
  it('sends timelineVersion, shows the notice on 409 lesson_updated and reloads the lesson', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const reloaded = new Promise<void>((resolve) => {
      release = resolve;
    });
    let lessonCalls = 0;
    const fetch = backend({
      [`GET /videos/${VIDEO}/lesson`]: async () => {
        lessonCalls += 1;
        if (lessonCalls === 1) return json(200, lesson({ timelineVersion: 3 }));
        await reloaded;
        return json(
          200,
          // the api mapped the position to the sentence that now covers it
          lesson({ timelineVersion: 4, progress: { currentSegmentIdx: 0, openAttempt: null } }),
        );
      },
      [`PUT /progress/${VIDEO}`]: [codedProblem(409, 'lesson_updated', { timelineVersion: 4 })],
    });
    await openLesson(fetch);
    await user.click(screen.getByRole('button', { name: 'Câu sau' }));
    await waitFor(() => expect(calls(fetch, 'PUT', `/progress/${VIDEO}`)).toHaveLength(1));
    expect(JSON.parse(String(calls(fetch, 'PUT', `/progress/${VIDEO}`)[0]?.[1].body))).toEqual({
      currentSegmentIdx: 1,
      timelineVersion: 3,
    });
    expect(await screen.findByText('Bài học vừa được cập nhật. Đang tải lại…')).toBeInTheDocument();
    expect(screen.queryByText('Không lưu được vị trí câu đang học.')).not.toBeInTheDocument();
    expect(screen.getByText('Câu 2 / 2')).toBeInTheDocument();
    release();
    await waitFor(() =>
      expect(screen.queryByText('Bài học vừa được cập nhật. Đang tải lại…')).not.toBeInTheDocument(),
    );
    expect(lessonCalls).toBe(2);
    // the page started again at the sentence the api gave
    expect(await screen.findByText('Câu 1 / 2')).toBeInTheDocument();
  });
});

describe('LessonPage default tab (spec 007 T057, FR-032)', () => {
  const quiz = (over: Partial<Quiz> = {}): Quiz => ({
    lesson: { videoId: VIDEO, title: 'Small talk', source: 'youtube', youtubeId: 'abcdefghijk', durationS: 60, level: 'B2', levelIsEstimate: false },
    state: 'ready',
    canRecreate: false,
    lastTab: null,
    hasDictationProgress: false,
    limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
    questions: [{ id: 'eeeeeeee-0000-4000-8000-000000000001', type: 'main', text: 'About what?', options: ['A', 'B', 'C'] }],
    openTry: null,
    results: { first: null, latest: null },
    ...over,
  });
  const withQuiz = (data: Quiz) =>
    backend({ [`GET /videos/${VIDEO}/quiz`]: [json(200, data)], [`PUT /videos/${VIDEO}/tab`]: [noContent()] });

  async function open(data: Quiz, search = '') {
    const fetch = withQuiz(data);
    const utils = renderApp(`/videos/${VIDEO}${search}`, fetch);
    await screen.findByRole('tablist');
    return { ...utils, fetch };
  }
  const selected = () => screen.getByRole('tab', { selected: true }).textContent;
  const savedTabs = (fetch: ReturnType<typeof mockBackend>) =>
    calls(fetch, 'PUT', `/videos/${VIDEO}/tab`).map(([, init]) => (JSON.parse(String(init.body)) as { tab: string }).tab);
  const unavailable = { state: 'unavailable' as const, questions: [] };

  it.each([
    ['the last tab was the quiz', { lastTab: 'quiz' as const, hasDictationProgress: true }, '1 · Nghe hiểu'],
    ['the last tab was dictation', { lastTab: 'dictation' as const }, '2 · Nghe chép'],
    ['there is dictation progress', { hasDictationProgress: true }, '2 · Nghe chép'],
    ['the lesson has no quiz', unavailable, '2 · Nghe chép'],
    ['the quiz is being made', { state: 'preparing' as const, questions: [] }, '2 · Nghe chép'],
    ['nothing was practised yet', {}, '1 · Nghe hiểu'],
  ])('on desktop, when %s: opens %s', async (_name, over, tab) => {
    await open(quiz(over));
    expect(selected()).toBe(tab);
  });

  it('neither downloads the transcript nor builds dictation while the quiz is the default tab (FR-021)', async () => {
    const { fetch } = await open(quiz());
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['quiz']));
    await screen.findByRole('radio', { name: 'A' });
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(0);
    expect(screen.queryByRole('textbox', { hidden: true })).not.toBeInTheDocument();
    expect(createYouTubePlayer).toHaveBeenCalledTimes(1);
  });

  it('follows ?tab= over the last tab', async () => {
    await open(quiz({ lastTab: 'quiz' }), '?tab=dictation');
    expect(selected()).toBe('2 · Nghe chép');
  });

  it('follows ?tab=quiz over dictation progress', async () => {
    await open(quiz({ hasDictationProgress: true }), '?tab=quiz');
    expect(selected()).toBe('1 · Nghe hiểu');
  });

  it('downloads the transcript once, when the dictation tab is opened', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz());
    await screen.findByRole('radio', { name: 'A' });
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    await screen.findByRole('textbox', { name: 'Câu bạn nghe được' });
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(1);
  });

  it('saves the tab that is opened', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz());
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['quiz']));
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['quiz', 'dictation']));
  });

  it.each([
    ['being made', 'preparing' as const],
    ['not available', 'unavailable' as const],
  ])('does not remember an automatic dictation tab while the quiz is %s (FR-032)', async (_name, state) => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ state, questions: [] }));
    await screen.findByRole('textbox', { name: 'Câu bạn nghe được' });
    await new Promise((r) => setTimeout(r, 50));
    expect(savedTabs(fetch)).toEqual([]);
    // A tab the learner chooses is remembered, also the one already shown.
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['dictation']));
    await user.click(screen.getByRole('tab', { name: '1 · Nghe hiểu' }));
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['dictation', 'quiz']));
  });

  it('stops dictation playback when the quiz tab is opened', async () => {
    const user = userEvent.setup();
    await open(quiz({ hasDictationProgress: true }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nghe lại câu' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Nghe lại câu' }));
    fakePlayer.calls = [];
    await user.click(screen.getByRole('tab', { name: '1 · Nghe hiểu' }));
    expect(fakePlayer.calls).toContain('pause');
    expect(fakePlayer.calls).not.toContain('play');
  });

  it('shows the level of the quiz read above the tabs', async () => {
    await open(quiz(), '?tab=quiz');
    const badge = screen.getByText('Trình độ B2');
    expect(badge.compareDocumentPosition(screen.getByRole('tablist')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['desktop, quiz tab', { width: 1440, finePointer: true }],
    ['a phone', { width: 390, finePointer: false }],
  ])('marks an AI estimate as one on %s (spec 004 FR-043)', async (_name, viewport) => {
    installMatchMedia(viewport);
    const data = quiz();
    await open({ ...data, lesson: { ...data.lesson, levelIsEstimate: true } }, '?tab=quiz');
    const badge = screen.getByRole('note', { name: 'Trình độ ước lượng: B2 (AI ước lượng)' });
    expect(badge).toHaveTextContent('B2 · AI ước lượng');
    expect(screen.queryByText('Trình độ B2')).not.toBeInTheDocument();
  });

  it('opens the quiz on a phone, whatever the last tab, and does not save the desktop-only screen', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ lastTab: 'dictation', hasDictationProgress: true }));
    expect(selected()).toBe('1 · Nghe hiểu');
    await waitFor(() => expect(savedTabs(fetch)).toEqual(['quiz']));
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    expect(screen.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeInTheDocument();
    expect(savedTabs(fetch)).toEqual(['quiz']);
  });
});
