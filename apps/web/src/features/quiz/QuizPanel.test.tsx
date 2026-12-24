// Spec 007 T039: every state of the "Quiz tab" table of contracts/ui-text.md, on the real lesson
// page with a fake backend and a fake YouTube player.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quiz, QuizResultSummary, QuizTryResult, QuizTryState } from '../../api';
import type { PlaybackEvent } from '../../player/player-controller';
import { installMatchMedia } from '../../test/matchMedia';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

const fakePlayer = vi.hoisted(() => {
  const listeners = new Set<(e: string) => void>();
  return {
    calls: [] as string[],
    time: 0,
    rate: 1,
    listeners,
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
      this.rate = r;
    },
    getPlaybackRate() {
      return this.rate;
    },
    getAvailablePlaybackRates() {
      return [0.5, 0.75, 1, 2];
    },
    onPlaybackEvent(listener: (e: string) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {},
    setSource() {},
  };
});

vi.mock('../../player/youtube', () => ({ createYouTubePlayer: vi.fn(() => Promise.resolve(fakePlayer)) }));
vi.mock('../../player/audio', () => ({ createAudioPlayer: vi.fn(() => fakePlayer) }));

const emit = (event: PlaybackEvent) => act(() => fakePlayer.listeners.forEach((l) => l(event)));

const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
const TRY = 'dddddddd-0000-4000-8000-000000000001';
const Q1 = 'eeeeeeee-0000-4000-8000-000000000001';
const Q2 = 'eeeeeeee-0000-4000-8000-000000000002';

const SECRET_SENTENCE = 'The secret sentence of the transcript.';

const questions: Quiz['questions'] = [
  { id: Q1, type: 'main', text: 'What is the talk about?', options: ['Trains', 'Shells', 'Money'] },
  { id: Q2, type: 'detail', text: 'Where does she sell?', options: ['By the sea', 'In town', 'Online'] },
];

const quiz = (over: Partial<Quiz> = {}): Quiz => ({
  lesson: { videoId: VIDEO, title: 'Small talk', source: 'youtube', youtubeId: 'abcdefghijk', durationS: 125, level: 'B1', levelIsEstimate: false },
  state: 'ready',
  canRecreate: false,
  lastTab: null,
  hasDictationProgress: false,
  limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
  questions,
  openTry: null,
  results: { first: null, latest: null },
  ...over,
});

const tryState = (over: Partial<QuizTryState> = {}): QuizTryState => ({
  id: TRY,
  number: 1,
  answers: {},
  listensStarted: 0,
  listensFinished: 0,
  shortPlaysUsed: 0,
  positionS: 0,
  shortParts: [],
  ...over,
});

const PARTS = [
  { startS: 0, endS: 32 },
  { startS: 32, endS: 61 },
];
const afterFirst = tryState({ listensStarted: 1, listensFinished: 1 });
const afterSecond = tryState({ listensStarted: 2, listensFinished: 2, shortParts: PARTS });

const result = (over: Partial<QuizTryResult> = {}): QuizTryResult => ({
  tryId: TRY,
  number: 1,
  firstScore: 50,
  finalScore: 100,
  total: 2,
  listensUsed: 2,
  shortPlaysUsed: 1,
  submittedAt: '2026-12-24T10:00:00Z',
  questions: [
    {
      id: Q1,
      text: questions[0]!.text,
      options: questions[0]!.options,
      firstAnswer: 0,
      finalAnswer: 1,
      correct: 1,
      evidence: [{ text: SECRET_SENTENCE, start: 3, end: 6 }],
      removed: false,
      reported: false,
      reportable: false,
    },
    {
      id: Q2,
      text: questions[1]!.text,
      options: questions[1]!.options,
      firstAnswer: 0,
      finalAnswer: 0,
      correct: 0,
      evidence: [{ text: 'She sells sea shells.', start: 70, end: 73 }],
      removed: false,
      reported: false,
      reportable: false,
    },
  ],
  transcript: [
    { text: SECRET_SENTENCE, start: 3, end: 6 },
    { text: 'She sells sea shells.', start: 70, end: 73 },
  ],
  ...over,
});

type Routes = Parameters<typeof mockBackend>[0];

function backend(data: Quiz = quiz(), extra: Routes = {}) {
  return mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    [`GET /videos/${VIDEO}/quiz`]: [json(200, data)],
    [`POST /videos/${VIDEO}/quiz/tries`]: [json(200, data.openTry ?? tryState())],
    [`POST /quiz-tries/${TRY}/listens`]: [json(200, tryState({ listensStarted: 1 }))],
    [`PATCH /quiz-tries/${TRY}`]: [json(200, data.openTry ?? tryState())],
    [`POST /quiz-tries/${TRY}/submit`]: [json(200, result())],
    'POST /activity': [noContent()],
    ...extra,
  });
}

type Fetch = ReturnType<typeof mockBackend>;
const calls = (fetch: Fetch, method: string, path: string) =>
  fetch.mock.calls.filter(([u, init]) => init.method === method && u.replace(/^\/api/, '') === path);
const bodies = (fetch: Fetch, method: string, path: string) =>
  calls(fetch, method, path).map(([, init]) => JSON.parse(String(init.body ?? 'null')) as Record<string, unknown>);
/** The calls that change the try, in the order they were sent. */
const writes = (fetch: Fetch) =>
  fetch.mock.calls
    .filter(([u, init]) => u.includes('/quiz') && init.method !== 'GET')
    .map(([u, init]) => `${init.method} ${u.replace(/^\/api/, '')} ${String(init.body ?? '')}`);

async function open(data: Quiz = quiz(), extra: Routes = {}, path = `/videos/${VIDEO}?tab=quiz`) {
  const fetch = backend(data, extra);
  const utils = renderApp(path, fetch);
  await screen.findByRole('heading', { level: 1, name: 'Small talk' });
  return { ...utils, fetch };
}

/** Waits until the player is ready, so that the listen buttons work. */
async function button(name: string | RegExp) {
  const el = await screen.findByRole('button', { name });
  await waitFor(() => expect(el).toBeEnabled());
  return el;
}

const question = (text: string) => screen.getByRole('group', { name: new RegExp(text.replace('?', '\\?')) });
const option = (q: string, name: string) => within(question(q)).getByRole('radio', { name });
const panel = () => screen.getByRole('tabpanel', { name: '1 · Nghe hiểu' });

beforeEach(() => {
  installMatchMedia({ width: 1440, finePointer: true });
  fakePlayer.calls = [];
  fakePlayer.time = 0;
  fakePlayer.rate = 1;
  fakePlayer.listeners.clear();
});

afterEach(() => installMatchMedia.restore());

describe('quiz states without a player', () => {
  it('preparing', async () => {
    await open(quiz({ state: 'preparing', questions: [] }));
    expect(screen.getByText('Quiz đang được tạo. Hãy quay lại sau.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('unavailable', async () => {
    await open(quiz({ state: 'unavailable', questions: [] }));
    expect(screen.getByText('Bài học này chưa có quiz.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nghe lượt/ })).not.toBeInTheDocument();
  });
});

describe('before listen 1', () => {
  it('shows the questions with 3 options, the rule and the start button; no transcript', async () => {
    const { fetch, container } = await open();
    expect(screen.getAllByRole('radio')).toHaveLength(6);
    expect(within(question('What is the talk about?')).getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByText('Bạn được nghe toàn bài 2 lượt, không tua được.')).toBeInTheDocument();
    expect(await button('Nghe lượt 1')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Nộp bài' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(SECRET_SENTENCE);
    expect(container).not.toHaveTextContent('Transcript');
    // The quiz tab's only read: the lesson (with the transcript) is not loaded.
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(0);
    expect(writes(fetch)).toEqual([]);
    // No seek bar and no speed choice before listen 1.
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('saves an answer chosen before listening, without using a listen', async () => {
    const user = userEvent.setup();
    const { fetch } = await open();
    await user.click(option('What is the talk about?', 'Shells'));
    expect(option('What is the talk about?', 'Shells')).toBeChecked();
    await waitFor(() => expect(calls(fetch, 'PATCH', `/quiz-tries/${TRY}`)).toHaveLength(1));
    expect(bodies(fetch, 'PATCH', `/quiz-tries/${TRY}`)[0]).toEqual({ answers: { [Q1]: 1 } });
    expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(0);
  });

  it('keeps the answer and says so when it cannot be saved', async () => {
    const user = userEvent.setup();
    await open(quiz(), { [`PATCH /quiz-tries/${TRY}`]: [problem(500, 'down'), json(200, tryState())] });
    await user.click(option('What is the talk about?', 'Shells'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chưa lưu được câu trả lời.');
    expect(option('What is the talk about?', 'Shells')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Lưu lại' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('listening', () => {
  it('starts the player in the click, asks the server beside it and shows pause, time and listen number', async () => {
    const user = userEvent.setup();
    const { fetch } = await open();
    await user.click(await button('Nghe lượt 1'));
    expect(fakePlayer.calls).toEqual(['rate 1', 'seek 0.00', 'play']);
    expect(screen.getByText('Lượt 1/2')).toBeInTheDocument();
    expect(screen.getByText('0:00 / 2:05')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạm dừng' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nộp bài' })).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
  });

  it('pauses and resumes; a pause on the video is followed', async () => {
    const user = userEvent.setup();
    const { fetch } = await open();
    await user.click(await button('Nghe lượt 1'));
    await user.click(screen.getByRole('button', { name: 'Tạm dừng' }));
    expect(fakePlayer.calls.at(-1)).toBe('pause');
    await user.click(screen.getByRole('button', { name: 'Nghe tiếp' }));
    expect(screen.getByRole('button', { name: 'Tạm dừng' })).toBeInTheDocument();
    emit('paused');
    expect(screen.getByRole('button', { name: 'Nghe tiếp' })).toBeInTheDocument();
    emit('playing');
    expect(screen.getByRole('button', { name: 'Tạm dừng' })).toBeInTheDocument();
    // Start and resume both ask; neither starts from another place.
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(2));
    expect(fakePlayer.calls.filter((c) => c.startsWith('seek'))).toEqual(['seek 0.00']);
  });

  it('stops the player and reads the quiz again when the server refuses the listen', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz(), {
      [`POST /quiz-tries/${TRY}/listens`]: [codedProblem(409, 'listen_limit')],
    });
    await user.click(await button('Nghe lượt 1'));
    expect(await screen.findByText('Bạn đã dùng hết lượt nghe.')).toBeInTheDocument();
    expect(fakePlayer.calls.at(-1)).toBe('pause');
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/quiz`).length).toBeGreaterThan(1);
  });

  it('shows listen 1 as ending when the media ends before the server has answered', async () => {
    const user = userEvent.setup();
    let answer: (r: Response) => void = () => undefined;
    const late = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    await open(quiz(), {
      [`POST /quiz-tries/${TRY}/listens`]: () => late,
      [`PATCH /quiz-tries/${TRY}`]: [json(200, afterFirst)],
    });
    await user.click(await button('Nghe lượt 1'));
    emit('ended');
    expect(screen.queryByRole('button', { name: 'Nghe lượt 1' })).not.toBeInTheDocument();
    expect(screen.getByText('Đang lưu…')).toBeInTheDocument();
    answer(json(200, tryState({ listensStarted: 1 })));
    expect(await button('Nghe lượt 2')).toBeInTheDocument();
  });

  it('goes back to the list when the lesson was removed meanwhile', async () => {
    const user = userEvent.setup();
    await open(quiz(), {
      [`GET /videos/${VIDEO}/quiz`]: [json(200, quiz()), problem(404, 'Not found')],
      [`POST /quiz-tries/${TRY}/listens`]: [problem(404, 'Not found')],
      'GET /videos': [json(200, [])],
      'GET /me/limits': [problem(404, 'Not found')],
    });
    await user.click(await button('Nghe lượt 1'));
    expect(await screen.findByText('Bài học này đã bị gỡ.')).toBeInTheDocument();
  });

  it('goes on from the saved position after a reload, with the answers', async () => {
    const user = userEvent.setup();
    const openTry = tryState({ listensStarted: 1, positionS: 42, answers: { [Q1]: 2 } });
    const { fetch } = await open(quiz({ openTry }), {
      [`POST /quiz-tries/${TRY}/listens`]: [json(200, openTry)],
    });
    expect(option('What is the talk about?', 'Money')).toBeChecked();
    expect(screen.getByText('Lượt 1/2')).toBeInTheDocument();
    expect(screen.getByText('0:42 / 2:05')).toBeInTheDocument();
    await user.click(await button('Nghe tiếp'));
    expect(fakePlayer.calls).toContain('seek 42.00');
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
  });

  it('pauses when the learner goes to dictation and keeps the listen', async () => {
    const user = userEvent.setup();
    await open(quiz(), { [`GET /videos/${VIDEO}/lesson`]: [problem(409, 'Not ready')] });
    await user.click(await button('Nghe lượt 1'));
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    expect(fakePlayer.calls.at(-1)).toBe('pause');
    await user.click(screen.getByRole('tab', { name: '1 · Nghe hiểu' }));
    expect(screen.getByRole('button', { name: 'Nghe tiếp' })).toBeInTheDocument();
    expect(screen.getByText('Lượt 1/2')).toBeInTheDocument();
  });

  it('sends the end of the listen, then offers listen 2 and submit', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz(), { [`PATCH /quiz-tries/${TRY}`]: [json(200, afterFirst)] });
    await user.click(await button('Nghe lượt 1'));
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
    emit('ended');
    expect(await button('Nghe lượt 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nộp bài' })).toBeEnabled();
    expect(bodies(fetch, 'PATCH', `/quiz-tries/${TRY}`).at(-1)).toMatchObject({ listenEnded: true });
  });

  it('saves no position once the listen has ended', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz(), { [`PATCH /quiz-tries/${TRY}`]: [json(200, afterFirst)] });
    await user.click(await button('Nghe lượt 1'));
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
    // 3 s in: less than the periodic save, so only a pause or the end could send it.
    fakePlayer.time = 1.4;
    await act(() => new Promise((r) => setTimeout(r, 450)));
    emit('ended');
    await button('Nghe lượt 2');
    const sent = bodies(fetch, 'PATCH', `/quiz-tries/${TRY}`);
    expect(sent).toEqual([{ answers: {}, listenEnded: true }]);
  });

  it('offers to try again when the end of the listen cannot be saved', async () => {
    const user = userEvent.setup();
    await open(quiz(), {
      [`PATCH /quiz-tries/${TRY}`]: [problem(500, 'down'), json(200, afterFirst)],
    });
    await user.click(await button('Nghe lượt 1'));
    emit('ended');
    await user.click(await button('Thử lại'));
    expect(await button('Nghe lượt 2')).toBeInTheDocument();
  });
});

describe('after listen 1', () => {
  it('saves the answers before listen 2 starts, at the chosen speed', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ openTry: afterFirst }), {
      [`POST /quiz-tries/${TRY}/listens`]: [json(200, tryState({ listensStarted: 2, listensFinished: 1 }))],
    });
    const speed = screen.getByRole('combobox', { name: 'Tốc độ' });
    expect(within(speed).getAllByRole('option').map((o) => o.textContent)).toEqual(['0.75x', '1x']);
    await user.selectOptions(speed, '0.75');
    await user.click(option('What is the talk about?', 'Trains'));
    await user.click(await button('Nghe lượt 2'));
    expect(fakePlayer.calls).toContain('rate 0.75');
    expect(screen.getByText('Lượt 2/2')).toBeInTheDocument();
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
    const sent = writes(fetch);
    expect(sent[0]).toContain('PATCH');
    expect(sent[1]).toContain('/listens');
  });

  it('starts listen 2 at the beginning, whatever position the server still holds', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ openTry: { ...afterFirst, positionS: 120 } }), {
      [`POST /quiz-tries/${TRY}/listens`]: [
        json(200, tryState({ listensStarted: 2, listensFinished: 1, positionS: 120 })),
      ],
    });
    await user.click(await button('Nghe lượt 2'));
    await waitFor(() => expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/listens`)).toHaveLength(1));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(fakePlayer.calls.filter((c) => c.startsWith('seek'))).toEqual(['seek 0.00']);
  });
});

describe('after listen 2', () => {
  it('lists the short parts by time with the plays left; no listen button', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ openTry: afterSecond }), {
      [`POST /quiz-tries/${TRY}/short-plays`]: [json(200, { ...afterSecond, shortPlaysUsed: 1 })],
    });
    expect(screen.getByText('Còn 3 lần nghe đoạn ngắn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nộp bài' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Nghe lượt/ })).not.toBeInTheDocument();
    await user.click(await button('0:32–1:01'));
    expect(fakePlayer.calls).toContain('seek 31.80');
    expect(await screen.findByText('Còn 2 lần nghe đoạn ngắn')).toBeInTheDocument();
    expect(bodies(fetch, 'POST', `/quiz-tries/${TRY}/short-plays`)).toEqual([{ startS: 32 }]);
    // While a part plays the others wait; it can be paused.
    expect(screen.getByRole('button', { name: '0:00–0:32' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Tạm dừng' }));
    await user.click(screen.getByRole('button', { name: 'Nghe tiếp' }));
    expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/short-plays`)).toHaveLength(1);
  });

  it('allows no fourth short play', async () => {
    await open(quiz({ openTry: { ...afterSecond, shortPlaysUsed: 3 } }));
    expect(screen.getByText('Còn 0 lần nghe đoạn ngắn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '0:00–0:32' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '0:32–1:01' })).toBeDisabled();
  });
});

describe('submit', () => {
  it('asks before submitting blank questions', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ openTry: { ...afterFirst, answers: { [Q1]: 1 } } }));
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Còn 1 câu chưa trả lời. Nộp bài?');
    await user.click(within(dialog).getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/submit`)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Nộp bài' }));
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
    expect(bodies(fetch, 'POST', `/quiz-tries/${TRY}/submit`)).toEqual([{ confirmBlank: true }]);
  });

  it('keeps the answers and lets the learner submit again after a failure', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(quiz({ openTry: { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } } }), {
      [`POST /quiz-tries/${TRY}/submit`]: [problem(500, 'down'), json(200, result())],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không nộp được bài.');
    expect(option('What is the talk about?', 'Shells')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
    expect(calls(fetch, 'POST', `/quiz-tries/${TRY}/submit`)).toHaveLength(2);
  });

  it('counts the blank questions the server names', async () => {
    const user = userEvent.setup();
    await open(quiz({ openTry: { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } } }), {
      [`POST /quiz-tries/${TRY}/submit`]: [codedProblem(409, 'blank_answers', { questionIds: [Q1, Q2] })],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Còn 2 câu chưa trả lời. Nộp bài?');
  });

  it('says the lesson is not ready when the server says so', async () => {
    const user = userEvent.setup();
    await open(quiz(), { [`POST /videos/${VIDEO}/quiz/tries`]: [codedProblem(409, 'video_not_ready')] });
    await user.click(await button('Nghe lượt 1'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Video này chưa sẵn sàng để luyện.');
    expect(fakePlayer.calls.at(-1)).toBe('pause');
  });

  it('reads the quiz again when the server has no finished listen', async () => {
    const user = userEvent.setup();
    const openTry = { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } };
    const { fetch } = await open(quiz({ openTry }), {
      [`GET /videos/${VIDEO}/quiz`]: [json(200, quiz({ openTry })), json(200, quiz({ openTry: tryState() }))],
      [`POST /quiz-tries/${TRY}/submit`]: [codedProblem(409, 'listen_not_finished')],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    expect(await button('Nghe lượt 1')).toBeInTheDocument();
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/quiz`)).toHaveLength(2);
  });

  it('starts a new try for the new quiz after it was replaced', async () => {
    const user = userEvent.setup();
    const NEW_TRY = 'dddddddd-0000-4000-8000-000000000009';
    const openTry = { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } };
    const { fetch } = await open(quiz({ openTry }), {
      // The api does not give an open try of a replaced quiz; the next start makes a new one.
      [`GET /videos/${VIDEO}/quiz`]: [json(200, quiz({ openTry })), json(200, quiz())],
      [`POST /quiz-tries/${TRY}/submit`]: [codedProblem(409, 'quiz_changed')],
      [`POST /videos/${VIDEO}/quiz/tries`]: [json(200, tryState({ id: NEW_TRY, number: 2 }))],
      [`PATCH /quiz-tries/${NEW_TRY}`]: [json(200, tryState({ id: NEW_TRY, number: 2 }))],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    await screen.findByText('Quiz đã được cập nhật. Hãy làm lại từ đầu.');
    await user.click(option('What is the talk about?', 'Money'));
    await waitFor(() => expect(calls(fetch, 'PATCH', `/quiz-tries/${NEW_TRY}`)).toHaveLength(1));
    expect(calls(fetch, 'POST', `/videos/${VIDEO}/quiz/tries`)).toHaveLength(1);
    expect(calls(fetch, 'PATCH', `/quiz-tries/${TRY}`)).toHaveLength(0);
  });

  it('starts again when the quiz was replaced', async () => {
    const user = userEvent.setup();
    const openTry = { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } };
    await open(quiz({ openTry }), {
      [`GET /videos/${VIDEO}/quiz`]: [json(200, quiz({ openTry })), json(200, quiz())],
      [`POST /quiz-tries/${TRY}/submit`]: [codedProblem(409, 'quiz_changed')],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    expect(await screen.findByText('Quiz đã được cập nhật. Hãy làm lại từ đầu.')).toBeInTheDocument();
    expect(await button('Nghe lượt 1')).toBeInTheDocument();
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
  });
});

describe('result', () => {
  async function submitted(data: QuizTryResult = result()) {
    const user = userEvent.setup();
    const utils = await open(quiz({ openTry: { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } } }), {
      [`POST /quiz-tries/${TRY}/submit`]: [json(200, data)],
    });
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    await screen.findByText('Điểm cuối');
    return { user, ...utils };
  }

  it('shows both scores, the listens, right or wrong with icon and text, the evidence and the transcript', async () => {
    await submitted();
    expect(screen.getByText('Điểm lần nghe đầu').parentElement).toHaveTextContent('50');
    expect(screen.getByText('Điểm cuối').parentElement).toHaveTextContent('100');
    expect(screen.getByText(/Đã nghe 2 lượt/)).toBeInTheDocument();
    expect(screen.getByText(/1 lần nghe đoạn ngắn/)).toBeInTheDocument();

    const items = screen.getAllByTestId('quiz-result-question');
    expect(items).toHaveLength(2);
    const first = within(items[0]!);
    const firstAnswer = first.getByTestId('first-answer');
    expect(firstAnswer).toHaveTextContent('Trains');
    expect(firstAnswer).toHaveTextContent('Sai');
    expect(firstAnswer).toHaveTextContent('✗');
    const finalAnswer = first.getByTestId('final-answer');
    expect(finalAnswer).toHaveTextContent('Shells');
    expect(finalAnswer).toHaveTextContent('Đúng');
    expect(finalAnswer).toHaveTextContent('✓');
    expect(first.getByTestId('correct-answer')).toHaveTextContent('Đáp án đúng: Shells');
    expect(first.getByText('Câu trong bài')).toBeInTheDocument();
    expect(first.getByText(SECRET_SENTENCE)).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Transcript' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
  });

  it('replays the evidence and then allows free listening with seek and speed', async () => {
    const { user } = await submitted();
    const first = within(screen.getAllByTestId('quiz-result-question')[0]!);
    fakePlayer.calls = [];
    await user.click(first.getByRole('button', { name: /Nghe đoạn này/ }));
    expect(fakePlayer.calls).toContain('seek 2.80');
    expect(fakePlayer.calls).toContain('play');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tốc độ' }), '0.5');
    expect(fakePlayer.rate).toBe(0.5);
    fireEvent.change(screen.getByRole('slider', { name: 'Vị trí' }), { target: { value: '90' } });
    await user.click(screen.getByRole('button', { name: 'Tạm dừng' }));
    await user.click(screen.getByRole('button', { name: 'Nghe' }));
    expect(fakePlayer.calls).toContain('seek 90.00');
  });

  it('marks a blank answer and a removed question', async () => {
    const data = result();
    data.questions[0] = { ...data.questions[0]!, firstAnswer: null, finalAnswer: null };
    data.questions[1] = { ...data.questions[1]!, removed: true };
    await submitted({ ...data, firstScore: null, finalScore: null, total: 0 });
    const items = screen.getAllByTestId('quiz-result-question');
    expect(within(items[0]!).getByTestId('final-answer')).toHaveTextContent('Chưa trả lời');
    expect(items[1]).toHaveTextContent('Câu này đã bị xoá, không tính điểm.');
    expect(screen.getByText('Điểm cuối').parentElement).toHaveTextContent('—');
  });

  it('opens the latest result again when there is no open try', async () => {
    const summary = { tryId: TRY, number: 1, firstScore: 50, finalScore: 100, total: 2, submittedAt: '2026-12-24T10:00:00Z' };
    const { fetch } = await open(quiz({ results: { first: summary, latest: summary } }), {
      [`GET /quiz-tries/${TRY}`]: [json(200, result())],
    });
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
    expect(writes(fetch)).toEqual([]);
  });
});

describe('audio lesson and phone', () => {
  const audio = (): Quiz => ({ ...quiz(), lesson: { ...quiz().lesson, source: 'audio', youtubeId: null } });

  it('shows the placeholder and no caption cover on an audio lesson', async () => {
    await open(audio(), {
      [`GET /videos/${VIDEO}/audio`]: [json(200, { url: 'https://store.test/a.m4a', expiresAt: '2026-12-24T10:15:00Z' })],
    });
    expect(screen.getByTestId('audio-placeholder')).toBeInTheDocument();
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
  });

  it('opens on the quiz on a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const { fetch } = await open(quiz(), {}, `/videos/${VIDEO}`);
    expect(screen.getByRole('tab', { name: '1 · Nghe hiểu' })).toHaveAttribute('aria-selected', 'true');
    expect(within(panel()).getAllByRole('radio')).toHaveLength(6);
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(0);
  });

  it('asks for a computer on the dictation tab of a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const user = userEvent.setup();
    const { fetch } = await open(quiz(), {}, `/videos/${VIDEO}`);
    await user.click(screen.getByRole('tab', { name: '2 · Nghe chép' }));
    expect(screen.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/lesson`)).toHaveLength(0);
  });
});

const summary = (over: Partial<QuizResultSummary> = {}): QuizResultSummary => ({
  tryId: TRY,
  number: 1,
  firstScore: 50,
  finalScore: 100,
  total: 2,
  submittedAt: '2026-12-24T10:00:00Z',
  ...over,
});
const TRY2 = 'dddddddd-0000-4000-8000-000000000002';
const second = summary({ tryId: TRY2, number: 2, firstScore: 0, finalScore: 33 });
const done = (over: Partial<Quiz> = {}): Quiz => quiz({ results: { first: summary(), latest: summary() }, ...over });
const twice = () => done({ results: { first: summary(), latest: second } });
const RESULT_ROUTES: Routes = {
  [`GET /quiz-tries/${TRY}`]: [json(200, result())],
  [`GET /quiz-tries/${TRY2}`]: [json(200, result({ tryId: TRY2, number: 2, firstScore: 0, finalScore: 33 }))],
};
const scoreCard = (name: string) => screen.getByText(name, { selector: 'span' }).parentElement!;
const RETAKE = 'Làm lại';

describe('retake and past results (T064, US4)', () => {
  it('offers to do it again and names the first try', async () => {
    await open(done(), RESULT_ROUTES);
    await screen.findByText('Điểm cuối');
    expect(screen.getByRole('button', { name: /^Lần đầu/ })).toHaveTextContent('50');
    expect(screen.getByRole('button', { name: /^Lần đầu/ })).toHaveTextContent('100');
    expect(screen.queryByRole('button', { name: /^Làm lại:/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETAKE })).toBeEnabled();
  });

  it('shows the first and the latest try and opens each', async () => {
    const user = userEvent.setup();
    await open(twice(), RESULT_ROUTES);
    await waitFor(() => expect(scoreCard('Điểm cuối')).toHaveTextContent('33'));
    const latest = screen.getByRole('button', { name: /^Làm lại:/ });
    expect(latest).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /^Lần đầu/ }));
    await waitFor(() => expect(scoreCard('Điểm cuối')).toHaveTextContent('100'));
    expect(screen.getByRole('button', { name: /^Lần đầu/ })).toHaveAttribute('aria-pressed', 'true');
    expect(latest).toHaveAttribute('aria-pressed', 'false');
  });

  it('starts a new try with empty answers, fresh limits and nothing of the old one to open', async () => {
    const user = userEvent.setup();
    const fresh = tryState({ id: TRY2, number: 2 });
    const { fetch, container } = await open(done(), {
      ...RESULT_ROUTES,
      [`GET /videos/${VIDEO}/quiz`]: [json(200, done()), json(200, done({ openTry: fresh }))],
      [`POST /videos/${VIDEO}/quiz/tries`]: [json(200, fresh)],
    });
    await screen.findByText('Điểm cuối');
    await user.click(screen.getByRole('button', { name: RETAKE }));
    expect(await button('Nghe lượt 1')).toBeInTheDocument();
    expect(calls(fetch, 'POST', `/videos/${VIDEO}/quiz/tries`)).toHaveLength(1);
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
    expect(screen.queryByTestId('caption-cover')).not.toBeInTheDocument();
    expect(screen.getByText('Làm lại', { selector: 'p' })).toBeInTheDocument();
    // The old scores stay visible; the old answers and transcript cannot be opened now (FR-021).
    expect(screen.getByTestId('quiz-past-scores')).toHaveTextContent('Lần đầu');
    expect(screen.getByTestId('quiz-past-scores')).toHaveTextContent('50');
    expect(screen.queryByRole('button', { name: /^Lần đầu/ })).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(SECRET_SENTENCE);
  });

  it('has the summary and the retake right after a submit', async () => {
    const user = userEvent.setup();
    await open(quiz({ openTry: { ...afterFirst, answers: { [Q1]: 1, [Q2]: 0 } } }));
    await user.click(screen.getByRole('button', { name: 'Nộp bài' }));
    await screen.findByText('Điểm cuối');
    expect(screen.getByRole('button', { name: /^Lần đầu/ })).toHaveTextContent('100');
    expect(screen.getByRole('button', { name: RETAKE })).toBeEnabled();
  });

  it('opens both past results when too few questions are left, without a new try', async () => {
    const user = userEvent.setup();
    const { fetch } = await open({ ...twice(), state: 'unavailable', questions: [], canRecreate: false }, RESULT_ROUTES);
    await waitFor(() => expect(scoreCard('Điểm cuối')).toHaveTextContent('33'));
    await user.click(screen.getByRole('button', { name: /^Lần đầu/ }));
    await waitFor(() => expect(scoreCard('Điểm cuối')).toHaveTextContent('100'));
    expect(screen.queryByRole('button', { name: RETAKE })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(calls(fetch, 'POST', `/videos/${VIDEO}/quiz/tries`)).toHaveLength(0);
  });

  it('keeps the result when a retake is refused because the quiz is gone', async () => {
    const user = userEvent.setup();
    await open(done(), {
      ...RESULT_ROUTES,
      [`GET /videos/${VIDEO}/quiz`]: [json(200, done()), json(200, done({ state: 'unavailable', questions: [] }))],
      [`POST /videos/${VIDEO}/quiz/tries`]: [codedProblem(409, 'quiz_unavailable')],
    });
    await screen.findByText('Điểm cuối');
    await user.click(screen.getByRole('button', { name: RETAKE }));
    expect(await screen.findByText('Bài học này chưa có quiz.')).toBeInTheDocument();
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: RETAKE })).not.toBeInTheDocument();
  });

  it('keeps the past results when the quiz is no longer available, without a retake', async () => {
    await open(done({ state: 'unavailable', questions: [] }), RESULT_ROUTES);
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
    expect(screen.getByText('Bài học này chưa có quiz.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: RETAKE })).not.toBeInTheDocument();
  });
});

describe('report a question (T073, FR-039)', () => {
  const Q_REPORT = `/quiz-questions/${Q1}/report`;
  const library = (over: { reported?: boolean } = {}) => {
    const data = result();
    data.questions[0] = { ...data.questions[0]!, reportable: true, ...over };
    return data;
  };
  async function openResult(data: QuizTryResult, extra: Routes = {}) {
    const user = userEvent.setup();
    const utils = await open(done(), { [`GET /quiz-tries/${TRY}`]: [json(200, data)], ...extra });
    await screen.findByText('Điểm cuối');
    const items = screen.getAllByTestId('quiz-result-question').map((i) => within(i));
    return { ...utils, user, first: items[0]!, other: items[1]! };
  }

  it('sends the reason and the note, then says it was reported', async () => {
    const { user, first, other, fetch } = await openResult(library(), { [`POST ${Q_REPORT}`]: [noContent()] });
    expect(other.queryByRole('button', { name: 'Báo câu hỏi lỗi' })).not.toBeInTheDocument();
    await user.click(first.getByRole('button', { name: 'Báo câu hỏi lỗi' }));
    const form = first.getByRole('form', { name: 'Báo câu hỏi lỗi' });
    expect(within(form).getAllByRole('radio').map((r) => r.closest('label')!.textContent?.trim())).toEqual([
      'Đáp án đúng bị sai',
      'Câu hỏi khó hiểu',
      'Không có trong bài nghe',
      'Khác',
    ]);
    await user.click(within(form).getByRole('radio', { name: 'Không có trong bài nghe' }));
    await user.type(within(form).getByRole('textbox'), '  not said  ');
    await user.click(within(form).getByRole('button', { name: 'Gửi báo lỗi' }));
    expect(await first.findByText('Đã báo lỗi câu này.')).toBeInTheDocument();
    expect(bodies(fetch, 'POST', Q_REPORT)).toEqual([{ reason: 'not_in_audio', note: 'not said' }]);
    expect(first.queryByRole('button', { name: 'Báo câu hỏi lỗi' })).not.toBeInTheDocument();
  });

  it('keeps the form and says so when the report cannot be sent', async () => {
    const { user, first } = await openResult(library(), { [`POST ${Q_REPORT}`]: [problem(500, 'down')] });
    await user.click(first.getByRole('button', { name: 'Báo câu hỏi lỗi' }));
    await user.click(first.getByRole('button', { name: 'Gửi báo lỗi' }));
    expect(await first.findByRole('alert')).toHaveTextContent('Không gửi được báo lỗi.');
    expect(first.getByRole('form', { name: 'Báo câu hỏi lỗi' })).toBeInTheDocument();
  });

  it('says when the question cannot be reported any more', async () => {
    const { user, first } = await openResult(library(), { [`POST ${Q_REPORT}`]: [codedProblem(409, 'not_reportable')] });
    await user.click(first.getByRole('button', { name: 'Báo câu hỏi lỗi' }));
    await user.click(first.getByRole('button', { name: 'Gửi báo lỗi' }));
    expect(await first.findByRole('alert')).toHaveTextContent('Câu này không báo lỗi được.');
  });

  it('shows a question reported before', async () => {
    const { first } = await openResult(library({ reported: true }));
    expect(first.getByText('Đã báo lỗi câu này.')).toBeInTheDocument();
    expect(first.queryByRole('button', { name: 'Báo câu hỏi lỗi' })).not.toBeInTheDocument();
  });
});

describe('new quiz of an own lesson (T073, FR-037)', () => {
  const NEW = 'Tạo quiz mới';
  const RECREATE = `/videos/${VIDEO}/quiz/recreate`;
  const none = (over: Partial<Quiz> = {}) => quiz({ state: 'unavailable', questions: [], canRecreate: true, ...over });
  const preparing = quiz({ state: 'preparing', questions: [] });

  it('asks for one and then says it is being made', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(none(), {
      [`GET /videos/${VIDEO}/quiz`]: [json(200, none()), json(200, preparing)],
      [`POST ${RECREATE}`]: [noContent()],
    });
    await user.click(screen.getByRole('button', { name: NEW }));
    expect(await screen.findByText('Quiz đang được tạo. Hãy quay lại sau.')).toBeInTheDocument();
    expect(calls(fetch, 'POST', RECREATE)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: NEW })).not.toBeInTheDocument();
  });

  it('is not offered without permission', async () => {
    await open(none({ canRecreate: false }));
    expect(screen.queryByRole('button', { name: NEW })).not.toBeInTheDocument();
  });

  it.each([
    ['recreate_limit', 'Bạn đã dùng hết lượt tạo quiz mới.'],
    ['quiz_job_open', 'Quiz đang được tạo. Hãy quay lại sau.'],
    ['other', 'Không tạo được quiz mới. Hãy thử lại.'],
  ])('explains the refusal %s', async (code, message) => {
    const user = userEvent.setup();
    await open(none(), { [`POST ${RECREATE}`]: [codedProblem(409, code)] });
    await user.click(screen.getByRole('button', { name: NEW }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it.each([
    ['with a result, the quiz staying ready', done({ canRecreate: true })],
    ['without a quiz, the state not changed yet', none()],
  ])('says it is being made and offers it no second time, %s', async (_name, data) => {
    const user = userEvent.setup();
    // The api keeps a ready quiz (and `canRecreate`) while the new one is made.
    const { fetch } = await open(data, { ...RESULT_ROUTES, [`POST ${RECREATE}`]: [noContent()] });
    await user.click(await screen.findByRole('button', { name: NEW }));
    expect(await screen.findByText('Quiz đang được tạo. Hãy quay lại sau.')).toBeInTheDocument();
    await waitFor(() => expect(calls(fetch, 'GET', `/videos/${VIDEO}/quiz`)).toHaveLength(2));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText('Quiz đang được tạo. Hãy quay lại sau.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: NEW })).not.toBeInTheDocument();
    expect(calls(fetch, 'POST', RECREATE)).toHaveLength(1);
  });

  it('reads the quiz again when quizzes are no longer available', async () => {
    const user = userEvent.setup();
    const { fetch } = await open(none(), {
      [`GET /videos/${VIDEO}/quiz`]: [json(200, none()), json(200, none({ canRecreate: false }))],
      [`POST ${RECREATE}`]: [codedProblem(409, 'quiz_unavailable')],
    });
    await user.click(screen.getByRole('button', { name: NEW }));
    await waitFor(() => expect(screen.queryByRole('button', { name: NEW })).not.toBeInTheDocument());
    expect(calls(fetch, 'GET', `/videos/${VIDEO}/quiz`)).toHaveLength(2);
    // Refused: nothing is being made.
    expect(screen.queryByText('Quiz đang được tạo. Hãy quay lại sau.')).not.toBeInTheDocument();
  });

  it('is offered with a result, and the past results stay while the new quiz is made', async () => {
    const user = userEvent.setup();
    await open(done({ canRecreate: true }), {
      ...RESULT_ROUTES,
      [`GET /videos/${VIDEO}/quiz`]: [
        json(200, done({ canRecreate: true })),
        json(200, done({ state: 'preparing', questions: [] })),
      ],
      [`POST ${RECREATE}`]: [noContent()],
    });
    await screen.findByText('Điểm cuối');
    await user.click(screen.getByRole('button', { name: NEW }));
    expect(await screen.findByText('Quiz đang được tạo. Hãy quay lại sau.')).toBeInTheDocument();
    expect(await screen.findByText('Điểm cuối')).toBeInTheDocument();
  });
});
