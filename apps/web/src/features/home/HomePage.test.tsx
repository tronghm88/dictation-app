import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { HomeNext, HomeWeek, Streak } from '../../api/types';
import { installMatchMedia } from '../../test/matchMedia';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

const VIDEO = '0193b6a0-0000-7000-8000-000000000101';

const dictation: NonNullable<HomeNext['main']> = {
  videoId: VIDEO,
  title: 'A day with Professor Whitman',
  youtubeId: 'fixtureLes1',
  source: 'youtube',
  exercise: 'dictation',
  done: 12,
  total: 40,
};

const next = (over: Partial<HomeNext> = {}): HomeNext => ({
  main: dictation,
  more: null,
  waitingDictation: null,
  cardsDue: 0,
  newLearner: false,
  preparing: false,
  ...over,
});

const week = ['14', '15', '16', '17', '18', '19', '20'].map((d) => ({ date: `2026-12-${d}`, qualified: d === '14' }));

const study = (over: Partial<Streak> = {}): Streak => ({
  today: '2026-12-15',
  dayCount: 42,
  fire: 77,
  todayQualified: false,
  missedDays: 0,
  todayActiveMinutes: 6,
  minActiveMinutes: 10,
  minLessons: 1,
  welcomeAfterMissedDays: 3,
  goalMinutes: 30,
  goalChoices: [15, 30, 45],
  week,
  heatmap: [],
  ...over,
});

type Routes = Parameters<typeof mockBackend>[0];

const open = (routes: Routes = {}) => {
  const fetch = mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /home': [json(200, next())],
    'GET /streak': [json(200, study())],
    'GET /home/week': [
      json(200, {
        thisWeek: { sentencesDone: 0, accuracy: null, cardsReviewed: 0 },
        lastWeek: { sentencesDone: 0, accuracy: null, cardsReviewed: 0 },
      }),
    ],
    'POST /home/events': [noContent()],
    ...routes,
  });
  return { fetch, ...renderApp('/', fetch) };
};

const mainTask = () => screen.findByRole('region', { name: 'Việc chính' });

describe('HomePage, main task (spec 010 US1)', () => {
  afterEach(() => installMatchMedia.restore());

  it('opens the unfinished dictation in one click', async () => {
    open();
    const task = await mainTask();
    expect(task).toHaveTextContent('A day with Professor Whitman');
    expect(task).toHaveTextContent('Nghe chép');
    expect(task).toHaveTextContent('12/40 câu');
    expect(within(task).getByRole('link', { name: 'Tiếp tục' })).toHaveAttribute('href', `/videos/${VIDEO}?tab=dictation`);
  });

  it('opens the quiz tab for a quiz', async () => {
    open({ 'GET /home': [json(200, next({ main: { ...dictation, exercise: 'quiz', done: 0, total: 0 } }))] });
    const task = await mainTask();
    expect(task).toHaveTextContent('Nghe hiểu');
    expect(task).not.toHaveTextContent('0/0');
    expect(within(task).getByRole('link', { name: 'Tiếp tục' })).toHaveAttribute('href', `/videos/${VIDEO}?tab=quiz`);
  });

  it('is the start page and the first menu item', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Trang chủ' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    const first = within(nav).getAllByRole('link')[0]!;
    expect(first).toHaveAccessibleName('Trang chủ');
    expect(first).toHaveAttribute('aria-current', 'page');
  });

  it('with nothing unfinished, offers only "Luyện tập"', async () => {
    open({ 'GET /home': [json(200, next({ main: null }))] });
    const task = await mainTask();
    expect(within(task).getByRole('link', { name: 'Luyện tập' })).toHaveAttribute('href', '/videos');
    expect(within(task).queryByRole('link', { name: 'Tiếp tục' })).not.toBeInTheDocument();
  });

  it('opens the library tab when the learner can see the library', async () => {
    open({
      'GET /home': [json(200, next({ main: null }))],
      'GET /me/limits': [
        json(200, { libraryEnabled: true, libraryAccess: true, dailyLessonQuota: 1, usedToday: 0 }),
      ],
    });
    const task = await mainTask();
    expect(await within(task).findByRole('link', { name: 'Luyện tập' })).toHaveAttribute('href', '/library');
  });

  it('asks without dictation on a phone and names the dictation that waits', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const waiting = { videoId: VIDEO, title: 'A day with Professor Whitman', youtubeId: 'fixtureLes1', source: 'youtube' as const };
    const { fetch } = open({ 'GET /home': [json(200, next({ main: null, waitingDictation: waiting }))] });
    expect(
      await screen.findByText('Bài nghe chép “A day with Professor Whitman” đang chờ bạn trên máy tính.'),
    ).toBeInTheDocument();
    const calls = fetch.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/home?'));
    expect(calls[0]).toBe('/api/home?dictation=false');
  });

  it('shows an error with a retry when the suggestions cannot be read', async () => {
    open({ 'GET /home': [problem(500, 'boom'), json(200, next())] });
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được việc cần làm.');
    screen.getByRole('button', { name: 'Thử lại' }).click();
    expect(await screen.findByRole('link', { name: 'Tiếp tục' })).toBeInTheDocument();
  });
});

describe('HomePage, study days and fire (spec 010 US2)', () => {
  afterEach(() => installMatchMedia.restore());

  const panel = () => screen.findByRole('region', { name: 'Nhịp học' });

  it('shows the fire, the day count and what today still needs', async () => {
    open();
    const fire = await panel();
    expect(await within(fire).findByTestId('fire')).toHaveTextContent('77/100');
    expect(within(fire).getByTestId('day-count')).toHaveTextContent('42 ngày đã học');
    expect(fire).toHaveTextContent('Còn 4 phút nữa, hoặc xong một bài.');
    expect(fire).not.toHaveTextContent('liên tiếp');
  });

  it('says that today counts', async () => {
    open({ 'GET /streak': [json(200, study({ todayQualified: true }))] });
    expect(await within(await panel()).findByText(/Hôm nay đã được tính/)).toBeInTheDocument();
  });

  it('marks the study days of this week, also for a screen reader', async () => {
    open();
    const days = within(await within(await panel()).findByRole('list', { name: 'Tuần này' })).getAllByRole('listitem');
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveAccessibleName('Thứ Hai: ngày học');
    expect(days[1]).toHaveAccessibleName('Thứ Ba: chưa học');
  });

  it('has no week strip on a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    open();
    const fire = await panel();
    await within(fire).findByTestId('fire');
    expect(within(fire).queryByRole('list', { name: 'Tuần này' })).not.toBeInTheDocument();
  });

  it('keeps the main task when the study days cannot be read', async () => {
    open({ 'GET /streak': [problem(500, 'boom')] });
    expect(await within(await panel()).findByRole('alert')).toHaveTextContent('Không tải được ngày học.');
    expect(await screen.findByRole('link', { name: 'Tiếp tục' })).toBeInTheDocument();
  });
});

describe('HomePage, cards and one more exercise (spec 010 US3)', () => {
  afterEach(() => installMatchMedia.restore());

  const other = { ...dictation, videoId: '0193b6a0-0000-7000-8000-000000000102', title: 'Another lesson', done: 2 };
  const both = { 'GET /home': [json(200, next({ more: other, cardsDue: 8 }))] };

  it('shows the due cards with a button to review them', async () => {
    open(both);
    const cards = await screen.findByRole('region', { name: 'Thẻ đến hạn' });
    expect(cards).toHaveTextContent('8 thẻ cần ôn');
    expect(within(cards).getByRole('link', { name: 'Ôn thẻ' })).toHaveAttribute('href', '/flashcards');
  });

  it('shows one more exercise on a computer', async () => {
    open(both);
    const more = await screen.findByRole('region', { name: 'Thêm một bài' });
    expect(more).toHaveTextContent('Another lesson');
    expect(within(more).getByRole('link', { name: 'Tiếp tục' })).toHaveAttribute(
      'href',
      `/videos/${other.videoId}?tab=dictation`,
    );
  });

  it('hides both blocks when there is nothing for them', async () => {
    open();
    await mainTask();
    expect(screen.queryByRole('region', { name: 'Thẻ đến hạn' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Thêm một bài' })).not.toBeInTheDocument();
  });

  it('never shows one more exercise on a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    open(both);
    await screen.findByRole('region', { name: 'Thẻ đến hạn' });
    expect(screen.queryByRole('region', { name: 'Thêm một bài' })).not.toBeInTheDocument();
  });
});

describe('HomePage, new and returning learners (spec 010 US4)', () => {
  const fresh = {
    'GET /home': [json(200, next({ newLearner: true, main: null }))],
    'GET /streak': [json(200, study({ dayCount: 0, fire: 0, todayActiveMinutes: 0 }))],
  };

  it('tells a new learner how to start, with one button and no library offer without access', async () => {
    open(fresh);
    expect(await screen.findByText('Học 10 phút hoặc xong một bài')).toBeInTheDocument();
    const intro = screen.getByRole('region', { name: 'Ba kiểu luyện tập' });
    expect(intro).toHaveTextContent('Nghe hiểu: nghe cả bài rồi trả lời câu hỏi.');
    expect(intro).toHaveTextContent('Nghe chép: nghe từng câu và gõ lại.');
    expect(intro).toHaveTextContent('Shadowing: nói theo bài và ghi âm.');
    expect(within(await mainTask()).getByRole('link', { name: 'Luyện tập' })).toHaveAttribute('href', '/videos');
    expect(screen.queryByText(/thư viện/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Chào mừng bạn quay lại.')).not.toBeInTheDocument();
  });

  it('says that the only lesson is being prepared and does not offer to start it', async () => {
    open({ 'GET /home': [json(200, next({ main: null, preparing: true }))] });
    expect(await screen.findByText('Bài học của bạn đang được chuẩn bị.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Tiếp tục' })).not.toBeInTheDocument();
  });

  it('welcomes a learner back after 3 missed days, without a word about loss', async () => {
    open({ 'GET /streak': [json(200, study({ missedDays: 3, fire: 63 }))] });
    expect(await screen.findByText('Chào mừng bạn quay lại.')).toBeInTheDocument();
    expect(screen.getByTestId('day-count')).toHaveTextContent('42 ngày đã học');
    expect(screen.getByTestId('fire')).toHaveTextContent('63/100');
    expect(screen.queryByText(/mất|nghỉ/i)).not.toBeInTheDocument();
  });

  it.each([
    ['after 2 missed days', { missedDays: 2 }],
    ['once today counts', { missedDays: 5, todayQualified: true }],
  ])('has no welcome %s', async (_name, over) => {
    open({ 'GET /streak': [json(200, study(over))] });
    await screen.findByTestId('fire');
    await mainTask();
    expect(screen.queryByText('Chào mừng bạn quay lại.')).not.toBeInTheDocument();
  });
});

describe('HomePage, daily goal (spec 010 US5)', () => {
  it('shows today’s minutes toward the goal', async () => {
    open();
    const fire = await screen.findByRole('region', { name: 'Nhịp học' });
    const bar = await within(fire).findByRole('progressbar', { name: 'Mục tiêu mỗi ngày' });
    expect(bar).toHaveAttribute('value', '6');
    expect(bar).toHaveAttribute('max', '30');
    expect(fire).toHaveTextContent('6/30 phút');
  });

  it('lets the learner choose another goal from today', async () => {
    const user = userEvent.setup();
    const { fetch } = open({
      'GET /streak': [json(200, study()), json(200, study({ goalMinutes: 15 }))],
      'PATCH /me/settings': [
        json(200, { locale: 'vi', name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 }, dailyGoalMinutes: 15 }),
      ],
    });
    const choice = await screen.findByRole('combobox', { name: 'Đổi mục tiêu' });
    expect(within(choice).getAllByRole('option').map((o) => o.textContent)).toEqual(['15 phút', '30 phút', '45 phút']);
    await user.selectOptions(choice, '15');
    expect(await screen.findByText('6/15 phút')).toBeInTheDocument();
    const patch = fetch.mock.calls.find(([, init]) => init.method === 'PATCH')!;
    expect(JSON.parse(patch[1].body as string)).toEqual({ dailyGoalMinutes: 15 });
  });
});

describe('HomePage, weekly numbers (spec 010 US6)', () => {
  afterEach(() => installMatchMedia.restore());

  const weeks: HomeWeek = {
    thisWeek: { sentencesDone: 5, accuracy: 0.9, cardsReviewed: 1 },
    lastWeek: { sentencesDone: 12, accuracy: null, cardsReviewed: 3 },
  };
  const withWeek = (body: HomeWeek) => ({ 'GET /home/week': [json(200, body)] });

  it('shows three numbers with last week beside them, a lower one without a warning', async () => {
    open(withWeek(weeks));
    const block = await screen.findByRole('region', { name: 'Tuần này so với tuần trước' });
    expect(within(block).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Câu đã làm5tuần trước: 12',
      'Độ chính xác lần đầu90%tuần trước: —',
      'Thẻ đã ôn1tuần trước: 3',
    ]);
    expect(within(block).queryByRole('alert')).not.toBeInTheDocument();
    expect(block.querySelector('.alert-error')).toBeNull();
  });

  it('is hidden when both weeks are empty', async () => {
    const empty = { sentencesDone: 0, accuracy: null, cardsReviewed: 0 };
    const { fetch } = open(withWeek({ thisWeek: empty, lastWeek: empty }));
    await mainTask();
    await screen.findByTestId('fire');
    expect(fetch.mock.calls.some(([url]) => url === '/api/home/week')).toBe(true);
    expect(screen.queryByRole('region', { name: 'Tuần này so với tuần trước' })).not.toBeInTheDocument();
  });

  it('is not read on a phone', async () => {
    installMatchMedia({ width: 390, finePointer: false });
    const { fetch } = open(withWeek(weeks));
    await mainTask();
    await screen.findByTestId('fire');
    expect(fetch.mock.calls.some(([url]) => url === '/api/home/week')).toBe(false);
  });
});

describe('HomePage, visit totals (spec 010 FR-031)', () => {
  const events = (fetch: ReturnType<typeof open>['fetch']) =>
    fetch.mock.calls.filter(([url]) => url === '/api/home/events').map(([, init]) => JSON.parse(init.body as string).event);

  const other = { ...dictation, videoId: '0193b6a0-0000-7000-8000-000000000102', title: 'Another lesson' };
  const all = { 'GET /home': [json(200, next({ more: other, cardsDue: 3 }))] };

  it('counts one visit per page open, also in StrictMode', async () => {
    const { fetch } = open();
    await mainTask();
    await screen.findByTestId('fire');
    expect(events(fetch)).toEqual(['visit']);
  });

  it.each([
    ['the main task', 'Việc chính', 'Tiếp tục'],
    ['one more exercise', 'Thêm một bài', 'Tiếp tục'],
    ['the cards', 'Thẻ đến hạn', 'Ôn thẻ'],
  ])('counts that a visit led to an exercise from %s', async (_name, region, link) => {
    const user = userEvent.setup();
    const { fetch } = open(all);
    await user.click(within(await screen.findByRole('region', { name: region })).getByRole('link', { name: link }));
    expect(events(fetch)).toEqual(['visit', 'exercise']);
  });

  it('does not count "Luyện tập" as an exercise, and ignores a failed call', async () => {
    const user = userEvent.setup();
    const { fetch } = open({
      'GET /home': [json(200, next({ main: null }))],
      'POST /home/events': [problem(429, 'Too many')],
    });
    await user.click(within(await mainTask()).getByRole('link', { name: 'Luyện tập' }));
    expect(events(fetch)).toEqual(['visit']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
