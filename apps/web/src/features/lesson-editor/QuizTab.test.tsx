import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, renderApp } from '../../test/renderApp';

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => new Promise(() => {})),
}));

const VID = '11111111-1111-4111-8111-111111111111';
const Q1 = '44444444-4444-4444-8444-000000000001';
const Q2 = '44444444-4444-4444-8444-000000000002';
const Q1_NEW = '44444444-4444-4444-8444-000000000009';

const LESSON = {
  video: {
    id: VID,
    source: 'youtube',
    youtubeId: 'abcdefghijk',
    durationS: 120,
    title: 'Small talk',
    cefrLevel: 'B1',
    categoryId: null,
    tags: [],
    levelEstimate: null,
    infoUpdatedAt: null,
  },
  timeline: { version: 1, savedAt: null, savedBy: null, sentences: [] },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};

const question = (id: string, text: string, answerIdx = 1) => ({
  id,
  type: 'detail',
  text,
  options: [`${text} one`, `${text} two`, `${text} three`],
  answerIdx,
  evidence: [{ text: `Evidence of ${text}`, start: 65.2, end: 68 }],
});

const quiz = (over: Record<string, unknown> = {}) => ({
  state: 'ready',
  outOfDate: false,
  levelDiffers: false,
  level: 'B1',
  promptVersion: 'quiz-v1',
  model: 'local',
  jobOpen: false,
  questions: [question(Q1, 'First'), question(Q2, 'Second', 0)],
  ...over,
});

const OUT_OF_DATE = 'Bài đã được sửa sau khi tạo quiz.';
const LEVEL_DIFFERS = 'Trình độ quiz khác trình độ đã xác nhận.';

type Route = Parameters<typeof mockBackend>[0][string];

// The quiz read is a function of the test's state, not a list: StrictMode may read twice.
function setup(quizRoute: Route = [json(200, quiz())], extra: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /me/role': [json(200, { isModerator: true })],
    'GET /library/filters': [json(200, { categories: [], tags: [], levels: [] })],
    [`GET /moderation/lessons/${VID}`]: [json(200, LESSON)],
    [`GET /moderation/lessons/${VID}/quiz`]: quizRoute,
    ...extra,
  });
  const utils = renderApp(`/videos/${VID}/edit?section=quiz`, fetch);
  return { ...utils, fetch, user: userEvent.setup() };
}

const callsTo = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, init]) => (init.method ?? 'GET') === method && u.replace(/^\/api/, '').split('?')[0] === path,
  );
const bodyOf = (call: [string, RequestInit]) => JSON.parse(String(call[1].body)) as unknown;
const card = (n: number) => screen.findByRole('article', { name: `Câu ${n}` });

describe('QuizTab (spec 007 T075)', () => {
  it('is the third section "Câu hỏi" and lists questions with the correct option and evidence', async () => {
    setup();
    expect(await screen.findByRole('tab', { name: 'Câu hỏi' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Thông tin bài học',
      'Timeline',
      'Câu hỏi',
    ]);
    const first = await card(1);
    expect(within(first).getByText('First')).toBeInTheDocument();
    const options = within(within(first).getByRole('list', { name: 'Lựa chọn' })).getAllByRole('listitem');
    expect(options).toHaveLength(3);
    // Marked by text (and an icon), not by colour alone.
    expect(options[1]).toHaveTextContent('Đáp án đúng');
    expect(options[1]!.querySelector('svg')).not.toBeNull();
    expect(options[0]).not.toHaveTextContent('Đáp án đúng');
    expect(within(first).getByText('Evidence of First')).toBeInTheDocument();
    expect(within(first).getByText('1:05')).toBeInTheDocument();
    expect(within(first).getByRole('button', { name: 'Sửa' })).toBeInTheDocument();
    expect(within(first).getByRole('button', { name: 'Xoá' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạo lại quiz' })).toBeEnabled();
    expect(screen.queryByText(OUT_OF_DATE)).not.toBeInTheDocument();
    expect(screen.queryByText(LEVEL_DIFFERS)).not.toBeInTheDocument();
  });

  it('shows the two notices', async () => {
    setup([json(200, quiz({ outOfDate: true, levelDiffers: true }))]);
    expect(await screen.findByText(OUT_OF_DATE)).toBeInTheDocument();
    expect(screen.getByText(LEVEL_DIFFERS)).toBeInTheDocument();
  });

  it('edits a question and shows the new version', async () => {
    const saved = { ...question(Q1_NEW, 'First', 2), text: 'Better question' };
    const { user, fetch } = setup(undefined, { [`PUT /moderation/quiz-questions/${Q1}`]: [json(200, saved)] });
    await user.click(within(await card(1)).getByRole('button', { name: 'Sửa' }));
    const form = screen.getByRole('form', { name: 'Sửa câu 1' });
    const text = within(form).getByRole('textbox', { name: 'Câu hỏi' });
    await user.clear(text);
    await user.type(text, '  Better question ');
    await user.click(within(form).getByRole('radio', { name: 'Lựa chọn 3 là đáp án đúng' }));
    await user.click(within(form).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
    expect(bodyOf(callsTo(fetch, 'PUT', `/moderation/quiz-questions/${Q1}`)[0]!)).toEqual({
      text: 'Better question',
      options: ['First one', 'First two', 'First three'],
      answerIdx: 2,
    });
    expect(within(await card(1)).getByText('Better question')).toBeInTheDocument();
  });

  it('refuses empty and equal options without calling the api', async () => {
    const { user, fetch } = setup();
    await user.click(within(await card(1)).getByRole('button', { name: 'Sửa' }));
    const form = screen.getByRole('form', { name: 'Sửa câu 1' });
    const second = within(form).getByRole('textbox', { name: 'Lựa chọn 2' });
    await user.clear(second);
    await user.type(second, 'FIRST ONE');
    await user.click(within(form).getByRole('button', { name: 'Lưu' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Ba lựa chọn phải khác nhau.');
    await user.clear(second);
    await user.click(within(form).getByRole('button', { name: 'Lưu' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Không được để trống');
    expect(callsTo(fetch, 'PUT', `/moderation/quiz-questions/${Q1}`)).toHaveLength(0);
    await user.click(within(form).getByRole('button', { name: 'Huỷ' }));
    expect(within(await card(1)).getByText('First two')).toBeInTheDocument();
  });

  it('reloads the list when the question was changed by someone else', async () => {
    const newer = quiz({ questions: [question(Q1_NEW, 'Newer'), question(Q2, 'Second', 0)] });
    let changed = false;
    const { user } = setup(() => json(200, changed ? newer : quiz()), {
      [`PUT /moderation/quiz-questions/${Q1}`]: () => {
        changed = true;
        return codedProblem(409, 'question_changed');
      },
    });
    await user.click(within(await card(1)).getByRole('button', { name: 'Sửa' }));
    const form = screen.getByRole('form', { name: 'Sửa câu 1' });
    await user.type(within(form).getByRole('textbox', { name: 'Câu hỏi' }), '?');
    await user.click(within(form).getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Newer')).toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Câu hỏi này đã được thay đổi.');
  });

  it('asks before switching to another section with an unsaved question', async () => {
    const { user } = setup();
    await user.click(within(await card(1)).getByRole('button', { name: 'Sửa' }));
    await user.type(screen.getByRole('textbox', { name: 'Câu hỏi' }), '?');
    await user.click(screen.getByRole('tab', { name: 'Thông tin bài học' }));
    const dialog = screen.getByRole('dialog', { name: 'Bạn có thay đổi chưa lưu.' });
    await user.click(within(dialog).getByRole('button', { name: 'Ở lại' }));
    expect(screen.getByRole('tab', { name: 'Câu hỏi' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: 'Câu hỏi' })).toHaveValue('First?');
  });

  it('moves focus between the three tabs with arrow, Home and End keys', async () => {
    const { user } = setup();
    const tab = (name: string) => screen.getByRole('tab', { name });
    (await screen.findByRole('tab', { name: 'Câu hỏi' })).focus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Thông tin bài học')).toHaveFocus();
    tab('Câu hỏi').focus();
    await user.keyboard('{ArrowLeft}');
    expect(tab('Timeline')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tab('Thông tin bài học')).toHaveFocus();
    await user.keyboard('{End}');
    expect(tab('Câu hỏi')).toHaveFocus();
  });

  it('removes a question after a confirmation', async () => {
    const { user, fetch } = setup(undefined, { [`DELETE /moderation/quiz-questions/${Q1}`]: [noContent()] });
    await user.click(within(await card(1)).getByRole('button', { name: 'Xoá' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Xoá câu hỏi này?' })).getByRole('button', { name: 'Huỷ' }));
    expect(callsTo(fetch, 'DELETE', `/moderation/quiz-questions/${Q1}`)).toHaveLength(0);
    await user.click(within(await card(1)).getByRole('button', { name: 'Xoá' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Xoá câu hỏi này?' })).getByRole('button', { name: 'Xoá câu hỏi' }),
    );
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(callsTo(fetch, 'DELETE', `/moderation/quiz-questions/${Q1}`)).toHaveLength(1);
  });

  it('asks for a new quiz after a confirmation and shows that it is being made', async () => {
    let queued = false;
    const { user, fetch } = setup(() => json(200, quiz({ jobOpen: queued })), {
      [`POST /moderation/lessons/${VID}/quiz/recreate`]: () => {
        queued = true;
        return json(202, { jobId: Q2 });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Tạo lại quiz' }));
    const dialog = screen.getByRole('dialog', { name: 'Tạo lại quiz?' });
    await user.click(within(dialog).getByRole('button', { name: 'Tạo lại quiz' }));
    expect(await screen.findByText('Đang tạo quiz mới…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạo lại quiz' })).toBeDisabled();
    expect(callsTo(fetch, 'POST', `/moderation/lessons/${VID}/quiz/recreate`)).toHaveLength(1);
  });

  it('says when the lesson has no quiz yet', async () => {
    setup([json(200, quiz({ state: 'unavailable', level: null, questions: [] }))]);
    expect(await screen.findByText('Bài học này chưa có quiz.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tạo lại quiz' })).toBeEnabled();
  });

  it('offers a retry when the quiz cannot be loaded', async () => {
    let down = true;
    const { user } = setup(() => (down ? codedProblem(500, 'internal') : json(200, quiz())));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được câu hỏi.');
    down = false;
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await card(1)).toBeInTheDocument();
  });
});
