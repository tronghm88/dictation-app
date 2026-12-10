import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lesson } from '../../api';
import { installMatchMedia } from '../../test/matchMedia';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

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
}));

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)),
}));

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
});

afterEach(() => installMatchMedia.restore());

describe('LessonPage layout (T075)', () => {
  it('shows the player, controls, time bar, counter, input and shortcut help', async () => {
    await openLesson();
    expect(screen.getByText('Câu 1 / 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nghe chậm 0.75x' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Tốc độ' })).toHaveValue('1');
    expect(within(screen.getByRole('combobox', { name: 'Tốc độ' })).getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('group', { name: 'Đoạn cần nghe lại' })).toBeInTheDocument();
    expect(screen.getByTestId('attempt-counts')).toHaveTextContent('nghe lại 0 lần / kiểm tra 0 lần');
    expect(answerBox()).toHaveValue('');
    expect(screen.getByRole('complementary', { name: 'Phím tắt' })).toHaveTextContent('Shift+Enter');
    // Caption cover band while the sentence is open (H-10).
    expect(screen.getByTestId('caption-cover')).toBeInTheDocument();
    // No translation before completion.
    expect(screen.queryByText('Tôi 20 tuổi.')).not.toBeInTheDocument();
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

  it('completes on a normalised match: translation, faded low-confidence word, then Enter goes next', async () => {
    const user = userEvent.setup();
    const { fetch } = await openLesson();
    await user.type(answerBox(), 'i am TWENTY years old!{Enter}');
    expect(await screen.findByText('Chính xác!')).toBeInTheDocument();
    expect(screen.getByText('Tôi 20 tuổi.')).toBeInTheDocument();
    expect(screen.getByText('old.')).toHaveClass(/lowConfidence/);
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
    expect(answerBox()).toBeDisabled();
    await waitFor(() => expect(calls(fetch, 'POST', '/attempts/att-1/finish')).toHaveLength(1));
    expect(await screen.findByText('100')).toBeInTheDocument();

    const next = screen.getByRole('button', { name: 'Tiếp theo ⏎' });
    expect(next).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Câu 2 / 2')).toBeInTheDocument();
    await waitFor(() => expect(calls(fetch, 'PUT', `/progress/${VIDEO}`)).toHaveLength(1));
    expect(JSON.parse(String(calls(fetch, 'PUT', `/progress/${VIDEO}`)[0]?.[1].body))).toEqual({
      currentSegmentIdx: 1,
    });
    expect(answerBox()).toHaveValue('');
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

    await user.click(screen.getByRole('button', { name: 'Báo lỗi' }));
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

  it('plays the selected time range (FR-023)', async () => {
    const user = userEvent.setup();
    await openLesson();
    screen.getByRole('slider', { name: 'Bắt đầu đoạn' }).focus();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await user.click(screen.getByRole('button', { name: 'Nghe đoạn đã chọn' }));
    expect(fakePlayer.calls).toContain('seek 1.30');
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
