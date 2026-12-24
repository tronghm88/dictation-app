import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../test/matchMedia';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';
import { reportEditorSearch } from './ReportsPage';

vi.mock('../../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => new Promise(() => {})),
}));

const VID = '11111111-1111-4111-8111-111111111111';
const VID2 = '11111111-1111-4111-8111-222222222222';
const SEG = '22222222-2222-4222-8222-000000000001';
const SEG_OLD = '22222222-2222-4222-8222-000000000009';
const R1 = '33333333-3333-4333-8333-000000000001';
const R2 = '33333333-3333-4333-8333-000000000002';
const R3 = '33333333-3333-4333-8333-000000000003';

const report = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'wrong_answer',
  note: null,
  createdAt: '2026-12-18T10:00:00Z',
  status: 'open',
  reporterLabel: 'Minh',
  statusNote: null,
  statusChangedAt: null,
  ...over,
});

const ACTIVE_GROUP = {
  segmentId: SEG,
  videoId: VID,
  videoTitle: 'Small talk',
  idx: 11,
  retired: false,
  snapshotText: 'I am twenty years old',
  snapshotStart: 40.1,
  count: 2,
  latestAt: '2026-12-18T10:00:00Z',
  reports: [
    report(R1, { note: 'It says 20' }),
    report(R2, { reporterLabel: 'a***@gmail.com', createdAt: '2026-12-17T10:00:00Z' }),
  ],
};

const RETIRED_GROUP = {
  segmentId: SEG_OLD,
  videoId: VID2,
  videoTitle: 'Weather',
  idx: 4,
  retired: true,
  snapshotText: 'It is raining so',
  snapshotStart: 4.5,
  count: 1,
  latestAt: '2026-12-16T10:00:00Z',
  reports: [report(R3, { kind: 'wrong_proper_noun' })],
};

const page = (items: unknown[], total = items.length) => json(200, { items, page: 1, total });

function backend(extra: Parameters<typeof mockBackend>[0] = {}) {
  return mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /me/role': [json(200, { isModerator: true })],
    'GET /moderation/reports/count': [json(200, { open: 3, byVideo: { [VID]: 2, [VID2]: 1 } })],
    'GET /moderation/reports': [page([ACTIVE_GROUP, RETIRED_GROUP])],
    'GET /moderation/quiz-reports': [page([])],
    ...extra,
  });
}

const callsTo = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, init]) => (init.method ?? 'GET') === method && u.replace(/^\/api/, '').split('?')[0] === path,
  );
const queryOf = (url: string) => new URL(url, 'http://x').searchParams;
const lastList = (fetch: ReturnType<typeof mockBackend>) => {
  const all = callsTo(fetch, 'GET', '/moderation/reports');
  return queryOf(all[all.length - 1]![0]);
};

const group = (name: RegExp) => screen.getByRole('article', { name });

beforeEach(() => installMatchMedia({ width: 1440, finePointer: true }));
afterEach(() => installMatchMedia.restore());

describe('reportEditorSearch (FR-035)', () => {
  it('opens an active sentence by id, and a retired one by its time', () => {
    expect(reportEditorSearch(ACTIVE_GROUP)).toBe(`?section=timeline&segment=${SEG}`);
    expect(reportEditorSearch(RETIRED_GROUP)).toBe('?section=timeline&at=4.5');
  });
});

describe('ReportsPage (spec 005 US4, T076)', () => {
  it('lists open reports by default, grouped by sentence, with the reporter label only', async () => {
    const fetch = backend();
    renderApp('/moderation/reports', fetch);
    expect(await screen.findByRole('heading', { level: 1, name: 'Báo lỗi bài học' })).toBeInTheDocument();
    const g = await screen.findByRole('article', { name: /Small talk.*Câu 12/ });
    expect(lastList(fetch).get('status')).toBe('open');
    expect(lastList(fetch).has('videoId')).toBe(false);
    expect(within(g).getByText('2 báo cáo')).toBeInTheDocument();
    expect(within(g).getByText('I am twenty years old')).toBeInTheDocument();
    expect(within(g).getByText('Người báo: Minh')).toBeInTheDocument();
    expect(within(g).getByText('Người báo: a***@gmail.com')).toBeInTheDocument();
    expect(within(g).getByText('It says 20')).toBeInTheDocument();
    expect(within(g).getAllByText('Đáp án sai')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Đang mở', pressed: true })).toBeInTheDocument();
  });

  it('links to the editor on the Timeline section with the sentence (or its time when retired)', async () => {
    renderApp('/moderation/reports', backend());
    const active = await screen.findByRole('article', { name: /Small talk.*Câu 12/ });
    expect(within(active).getByRole('link', { name: 'Mở trong trình sửa' })).toHaveAttribute(
      'href',
      `/videos/${VID}/edit?section=timeline&segment=${SEG}`,
    );
    const retired = group(/Weather.*Câu 5/);
    expect(within(retired).getByText('Đã thay đổi')).toBeInTheDocument();
    expect(within(retired).getByText('It is raining so')).toBeInTheDocument();
    expect(
      within(retired).getByText('Câu này đã được sửa; mở câu hiện tại ở cùng thời điểm.'),
    ).toBeInTheDocument();
    expect(within(retired).getByText('Gợi ý tên riêng sai')).toBeInTheDocument();
    expect(within(retired).getByRole('link', { name: 'Mở trong trình sửa' })).toHaveAttribute(
      'href',
      `/videos/${VID2}/edit?section=timeline&at=4.5`,
    );
  });

  it('opens the editor on the active sentence that covers a retired report', async () => {
    const user = userEvent.setup();
    const lesson = {
      video: {
        id: VID2,
        source: 'youtube',
        youtubeId: 'abcdefghijk',
        durationS: 60,
        title: 'Weather',
        cefrLevel: null,
        categoryId: null,
        tags: [],
        levelEstimate: null,
        infoUpdatedAt: null,
      },
      timeline: {
        version: 2,
        savedAt: null,
        savedBy: null,
        sentences: [
          { id: 'a', idx: 0, start: 1, end: 3, words: [{ w: 'Hi', start: 1.1, end: 2, score: 1 }], translationPending: false, openReports: 0 },
          { id: 'b', idx: 1, start: 4, end: 6, words: [{ w: 'Rain', start: 4.1, end: 5, score: 1 }], translationPending: false, openReports: 0 },
        ],
      },
      config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
    };
    renderApp(
      '/moderation/reports',
      backend({
        [`GET /moderation/lessons/${VID2}`]: [json(200, lesson)],
        'GET /library/filters': [json(200, { categories: [], tags: [], levels: [] })],
      }),
    );
    const retired = await screen.findByRole('article', { name: /Weather/ });
    await user.click(within(retired).getByRole('link', { name: 'Mở trong trình sửa' }));
    expect(await screen.findByRole('region', { name: 'Câu 2' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
  });

  it('filters by status and by lesson', async () => {
    const user = userEvent.setup();
    const fetch = backend();
    const { router } = renderApp('/moderation/reports', fetch);
    await screen.findByRole('article', { name: /Small talk/ });

    await user.click(
      within(screen.getByRole('group', { name: 'Trạng thái' })).getByRole('button', { name: 'Đã xử lý' }),
    );
    await waitFor(() => expect(lastList(fetch).get('status')).toBe('resolved'));
    expect(router.state.location.search).toBe('?status=resolved');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Bài học' }), 'Weather');
    await waitFor(() => expect(lastList(fetch).get('videoId')).toBe(VID2));
    expect(lastList(fetch).get('status')).toBe('resolved');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Bài học' }), 'Tất cả bài học');
    await waitFor(() => expect(lastList(fetch).has('videoId')).toBe(false));
  });

  it('resolves a report with an optional note, then reloads the list and the nav count', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      [`PUT /moderation/reports/${R1}/status`]: [json(200, report(R1, { status: 'resolved' }))],
    });
    renderApp('/moderation/reports', fetch);
    const g = await screen.findByRole('article', { name: /Small talk/ });
    const first = within(g).getAllByRole('listitem')[0]!;
    await user.click(within(first).getByRole('button', { name: 'Ghi chú' }));
    const box = within(first).getByRole('textbox', { name: 'Ghi chú' });
    expect(box).toHaveAttribute('maxLength', '500');
    await user.type(box, '  Fixed the word  ');
    const listBefore = callsTo(fetch, 'GET', '/moderation/reports').length;
    const countBefore = callsTo(fetch, 'GET', '/moderation/reports/count').length;
    await user.click(within(first).getByRole('button', { name: 'Đánh dấu đã xử lý' }));

    await waitFor(() => expect(callsTo(fetch, 'PUT', `/moderation/reports/${R1}/status`)).toHaveLength(1));
    const [, init] = callsTo(fetch, 'PUT', `/moderation/reports/${R1}/status`)[0]!;
    expect(JSON.parse(String(init.body))).toEqual({ status: 'resolved', note: 'Fixed the word' });
    await waitFor(() => expect(callsTo(fetch, 'GET', '/moderation/reports').length).toBeGreaterThan(listBefore));
    await waitFor(() =>
      expect(callsTo(fetch, 'GET', '/moderation/reports/count').length).toBeGreaterThan(countBefore),
    );
  });

  it('dismisses without a note (note null)', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      [`PUT /moderation/reports/${R3}/status`]: [json(200, report(R3, { status: 'dismissed' }))],
    });
    renderApp('/moderation/reports', fetch);
    const g = await screen.findByRole('article', { name: /Weather/ });
    await user.click(within(g).getByRole('button', { name: 'Bỏ qua' }));
    await waitFor(() => expect(callsTo(fetch, 'PUT', `/moderation/reports/${R3}/status`)).toHaveLength(1));
    const [, init] = callsTo(fetch, 'PUT', `/moderation/reports/${R3}/status`)[0]!;
    expect(JSON.parse(String(init.body))).toEqual({ status: 'dismissed', note: null });
  });

  it('shows status, date and note of a handled report and offers "Mở lại"', async () => {
    const user = userEvent.setup();
    const handled = {
      ...ACTIVE_GROUP,
      count: 1,
      reports: [report(R1, { status: 'resolved', statusNote: 'Split it', statusChangedAt: '2026-12-19T08:00:00Z' })],
    };
    const fetch = backend({
      'GET /moderation/reports': [page([handled])],
      [`PUT /moderation/reports/${R1}/status`]: [json(200, report(R1))],
    });
    renderApp('/moderation/reports?status=resolved', fetch);
    const g = await screen.findByRole('article', { name: /Small talk/ });
    expect(lastList(fetch).get('status')).toBe('resolved');
    expect(within(g).getByText(/Ghi chú: Split it/)).toBeInTheDocument();
    expect(within(g).queryByRole('button', { name: 'Đánh dấu đã xử lý' })).not.toBeInTheDocument();
    await user.click(within(g).getByRole('button', { name: 'Mở lại' }));
    await waitFor(() => expect(callsTo(fetch, 'PUT', `/moderation/reports/${R1}/status`)).toHaveLength(1));
    const [, init] = callsTo(fetch, 'PUT', `/moderation/reports/${R1}/status`)[0]!;
    expect(JSON.parse(String(init.body))).toEqual({ status: 'open', note: null });
  });

  it('shows a save error when the status change fails', async () => {
    const user = userEvent.setup();
    const fetch = backend({ [`PUT /moderation/reports/${R3}/status`]: [codedProblem(500, 'internal')] });
    renderApp('/moderation/reports', fetch);
    const g = await screen.findByRole('article', { name: /Weather/ });
    await user.click(within(g).getByRole('button', { name: 'Đánh dấu đã xử lý' }));
    expect(await within(g).findByRole('alert')).toHaveTextContent('Không lưu được. Hãy thử lại.');
  });

  it('pages through more than 50 sentences', async () => {
    const user = userEvent.setup();
    const fetch = backend({ 'GET /moderation/reports': [page([ACTIVE_GROUP], 120)] });
    renderApp('/moderation/reports', fetch);
    expect(await screen.findByText('Trang 1 / 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() => expect(lastList(fetch).get('page')).toBe('2'));
  });

  it('shows an empty list', async () => {
    renderApp('/moderation/reports', backend({ 'GET /moderation/reports': [page([])] }));
    expect(await screen.findByText('Không có báo cáo nào.')).toBeInTheDocument();
  });

  it('says the role is gone on 403 not_moderator', async () => {
    renderApp('/moderation/reports', backend({ 'GET /moderation/reports': [codedProblem(403, 'not_moderator')] }));
    expect(await screen.findByText('Bạn không còn quyền sửa bài học.')).toBeInTheDocument();
  });
});

describe('"Báo lỗi bài học" nav item (spec 005 T077)', () => {
  it('shows moderators the item with the open report count', async () => {
    renderApp('/moderation/reports', backend());
    const link = await screen.findByRole('link', { name: /Báo lỗi bài học.*3 báo cáo/ });
    expect(link).toHaveAttribute('href', '/moderation/reports');
    expect(link).toHaveAttribute('aria-current', 'page');
    // the AI evaluation reports keep their own item
    expect(screen.getByRole('link', { name: 'Báo cáo' })).not.toHaveAttribute('aria-current');
  });

  it('is hidden from learners who are not moderators', async () => {
    const fetch = backend({ 'GET /me/role': [json(200, { isModerator: false })], 'GET /videos': [json(200, [])] });
    renderApp('/videos', fetch);
    expect(await screen.findByRole('heading', { name: 'Luyện nghe' })).toBeInTheDocument();
    await waitFor(() => expect(callsTo(fetch, 'GET', '/me/role')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('link', { name: /Báo lỗi bài học/ })).not.toBeInTheDocument();
    expect(callsTo(fetch, 'GET', '/moderation/reports/count')).toHaveLength(0);
  });
});

const QR1 = '55555555-5555-4555-8555-000000000001';
const QR2 = '55555555-5555-4555-8555-000000000002';
const quizReport = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  reason: 'wrong_answer',
  note: null,
  createdAt: '2026-12-18T10:00:00Z',
  status: 'open',
  reporterLabel: 'Lan',
  ...over,
});
const QUIZ_GROUP = {
  questionId: '44444444-4444-4444-8444-000000000001',
  videoId: VID,
  videoTitle: 'Small talk',
  text: 'How old is she?',
  options: ['Ten', 'Twenty', 'Thirty'],
  answerIdx: 1,
  evidence: [{ text: 'I am twenty years old.', start: 40, end: 43 }],
  changed: false,
  count: 2,
  latestAt: '2026-12-18T10:00:00Z',
  reports: [quizReport(QR1, { note: 'Should be Ten' }), quizReport(QR2, { reason: 'not_in_audio' })],
};

const quizSection = () => screen.findByRole('region', { name: 'Câu hỏi quiz' });

describe('ReportsPage quiz question reports (spec 007 T076)', () => {
  it('lists them in a second group with the question, correct option, evidence and reports', async () => {
    const fetch = backend({ 'GET /moderation/quiz-reports': [page([QUIZ_GROUP])] });
    renderApp('/moderation/reports', fetch);
    const section = await quizSection();
    const g = await within(section).findByRole('article', { name: /Small talk/ });
    expect(within(g).getByText('How old is she?')).toBeInTheDocument();
    const options = within(within(g).getByRole('list', { name: 'Lựa chọn' })).getAllByRole('listitem');
    expect(options[1]).toHaveTextContent('Đáp án đúng');
    expect(within(g).getByText('I am twenty years old.')).toBeInTheDocument();
    expect(within(g).getByText('2 báo cáo')).toBeInTheDocument();
    expect(within(g).getAllByText('Người báo: Lan')).toHaveLength(2);
    expect(within(g).getByText('Đáp án đúng bị sai')).toBeInTheDocument();
    expect(within(g).getByText('Không có trong bài nghe')).toBeInTheDocument();
    expect(within(g).getByText('Should be Ten')).toBeInTheDocument();
    expect(within(g).getByRole('link', { name: 'Mở trong trình sửa' })).toHaveAttribute(
      'href',
      `/videos/${VID}/edit?section=quiz`,
    );
    const q = callsTo(fetch, 'GET', '/moderation/quiz-reports')[0]!;
    expect(queryOf(q[0]).get('status')).toBe('open');
  });

  it('accepts a report only after the confirm dialog, then reloads the list and the count', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      'GET /moderation/quiz-reports': [page([QUIZ_GROUP])],
      [`PUT /moderation/quiz-reports/${QR1}/status`]: [json(200, quizReport(QR1, { status: 'accepted' }))],
    });
    renderApp('/moderation/reports', fetch);
    const g = await within(await quizSection()).findByRole('article', { name: /Small talk/ });
    const first = within(g).getByText('Should be Ten').closest('li')!;
    const put = () => callsTo(fetch, 'PUT', `/moderation/quiz-reports/${QR1}/status`);

    await user.click(within(first).getByRole('button', { name: 'Chấp nhận (xoá câu hỏi)' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(put()).toHaveLength(0);

    const countBefore = callsTo(fetch, 'GET', '/moderation/reports/count').length;
    const listBefore = callsTo(fetch, 'GET', '/moderation/quiz-reports').length;
    await user.click(within(first).getByRole('button', { name: 'Chấp nhận (xoá câu hỏi)' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Chấp nhận (xoá câu hỏi)' }),
    );
    await waitFor(() => expect(put()).toHaveLength(1));
    expect(JSON.parse(String(put()[0]![1].body))).toEqual({ status: 'accepted' });
    await waitFor(() =>
      expect(callsTo(fetch, 'GET', '/moderation/quiz-reports').length).toBeGreaterThan(listBefore),
    );
    await waitFor(() =>
      expect(callsTo(fetch, 'GET', '/moderation/reports/count').length).toBeGreaterThan(countBefore),
    );
  });

  it('dismisses without a dialog', async () => {
    const user = userEvent.setup();
    const fetch = backend({
      'GET /moderation/quiz-reports': [page([{ ...QUIZ_GROUP, count: 1, reports: [quizReport(QR1)] }])],
      [`PUT /moderation/quiz-reports/${QR1}/status`]: [json(200, quizReport(QR1, { status: 'dismissed' }))],
    });
    renderApp('/moderation/reports', fetch);
    const section = await quizSection();
    await user.click(await within(section).findByRole('button', { name: 'Bỏ qua' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(callsTo(fetch, 'PUT', `/moderation/quiz-reports/${QR1}/status`)).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetch, 'PUT', `/moderation/quiz-reports/${QR1}/status`)[0]![1].body))).toEqual({
      status: 'dismissed',
    });
  });

  it('maps "Đã xử lý" to accepted reports, which cannot be changed', async () => {
    const accepted = { ...QUIZ_GROUP, count: 1, reports: [quizReport(QR1, { status: 'accepted' })] };
    const fetch = backend({ 'GET /moderation/quiz-reports': [page([accepted])] });
    renderApp('/moderation/reports?status=resolved', fetch);
    const section = await quizSection();
    const g = await within(section).findByRole('article', { name: /Small talk/ });
    expect(queryOf(callsTo(fetch, 'GET', '/moderation/quiz-reports')[0]![0]).get('status')).toBe('accepted');
    expect(within(g).getByText('Đã chấp nhận')).toBeInTheDocument();
    expect(within(g).queryByRole('button')).not.toBeInTheDocument();
  });

  it('reopens a dismissed report', async () => {
    const user = userEvent.setup();
    const dismissed = { ...QUIZ_GROUP, count: 1, reports: [quizReport(QR1, { status: 'dismissed' })] };
    const fetch = backend({
      'GET /moderation/quiz-reports': [page([dismissed])],
      [`PUT /moderation/quiz-reports/${QR1}/status`]: [json(200, quizReport(QR1))],
    });
    renderApp('/moderation/reports?status=dismissed', fetch);
    await user.click(await within(await quizSection()).findByRole('button', { name: 'Mở lại' }));
    await waitFor(() => expect(callsTo(fetch, 'PUT', `/moderation/quiz-reports/${QR1}/status`)).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetch, 'PUT', `/moderation/quiz-reports/${QR1}/status`)[0]![1].body))).toEqual({
      status: 'open',
    });
  });

  it('reloads the list when the report is already accepted (409 report_final)', async () => {
    const user = userEvent.setup();
    let final = false;
    const fetch = backend({
      'GET /moderation/quiz-reports': () =>
        page(final ? [] : [{ ...QUIZ_GROUP, count: 1, reports: [quizReport(QR1)] }]),
      [`PUT /moderation/quiz-reports/${QR1}/status`]: () => {
        final = true;
        return codedProblem(409, 'report_final');
      },
    });
    renderApp('/moderation/reports', fetch);
    const section = await quizSection();
    await user.click(await within(section).findByRole('button', { name: 'Bỏ qua' }));
    expect(await within(section).findByText('Không có báo cáo câu hỏi nào.')).toBeInTheDocument();
  });
});

describe('ReportsPage quiz question edited after the report (spec 007 T076)', () => {
  const NOTICE = 'Câu hỏi đã thay đổi sau khi có báo cáo (được sửa, bị xoá hoặc quiz được tạo lại). Nếu câu đã được sửa, chấp nhận vẫn sẽ xoá phiên bản hiện tại.';
  const groupOf = async (over: Record<string, unknown>, status = '') => {
    renderApp(
      `/moderation/reports${status}`,
      backend({ 'GET /moderation/quiz-reports': [page([{ ...QUIZ_GROUP, count: 1, ...over }])] }),
    );
    return within(await quizSection()).findByRole('article', { name: /Small talk/ });
  };

  it('marks the group and repeats the notice in the accept dialog, with icon and text', async () => {
    const user = userEvent.setup();
    const g = await groupOf({ changed: true, reports: [quizReport(QR1)] });
    expect(within(g).getByText('Đã thay đổi')).toBeInTheDocument();
    expect(within(g).getByText(NOTICE).querySelector('svg')).not.toBeNull();
    await user.click(within(g).getByRole('button', { name: 'Chấp nhận (xoá câu hỏi)' }));
    expect(within(screen.getByRole('dialog')).getByText(NOTICE).querySelector('svg')).not.toBeNull();
  });

  it('shows no notice for a question that was not edited', async () => {
    const user = userEvent.setup();
    const g = await groupOf({ changed: false, reports: [quizReport(QR1)] });
    await user.click(within(g).getByRole('button', { name: 'Chấp nhận (xoá câu hỏi)' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(within(g).queryByText('Đã thay đổi')).not.toBeInTheDocument();
  });

  it('keeps only the mark when nothing can be accepted any more', async () => {
    const g = await groupOf(
      { changed: true, reports: [quizReport(QR1, { status: 'accepted' })] },
      '?status=resolved',
    );
    expect(within(g).getByText('Đã thay đổi')).toBeInTheDocument();
    expect(within(g).queryByText(NOTICE)).not.toBeInTheDocument();
  });
});
