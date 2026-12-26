import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Streak } from '../../api/types';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

const week = ['14', '15', '16', '17', '18', '19', '20'].map((d) => ({ date: `2026-12-${d}`, qualified: d < '16' }));

const streak = (over: Partial<Streak> = {}): Streak => ({
  today: '2026-12-16',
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
  heatmap: [
    { date: '2026-12-14', activeMinutes: 31, lessonsCompleted: 0, sentencesDone: 40, cardsReviewed: 3, qualified: true },
    { date: '2026-12-15', activeMinutes: 10, lessonsCompleted: 1, sentencesDone: 12, cardsReviewed: 0, qualified: true },
    { date: '2026-12-16', activeMinutes: 12, lessonsCompleted: 0, sentencesDone: 6, cardsReviewed: 0, qualified: false },
  ],
  ...over,
});

const open = (...answers: Response[]) =>
  renderApp(
    '/streak',
    mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], 'GET /streak': answers }),
  );

describe('StreakPage (T133, US7)', () => {
  it('shows "Ngày học" with the day count and the fire, and no current or longest streak', async () => {
    open(json(200, streak()));
    expect(await screen.findByRole('heading', { level: 1, name: 'Ngày học' })).toBeInTheDocument();
    expect(await screen.findByTestId('day-count')).toHaveTextContent('42 ngày');
    expect(screen.getByTestId('fire')).toHaveTextContent('77/100');
    expect(screen.queryByText(/Chuỗi/)).not.toBeInTheDocument();
  });

  it('says what today still needs, with the numbers of the api', async () => {
    open(json(200, streak({ minActiveMinutes: 40 })));
    const today = await screen.findByTestId('streak-today');
    expect(today).toHaveTextContent('Còn 34 phút nữa, hoặc xong một bài.');
    expect(within(today).getByRole('progressbar')).toHaveAttribute('value', '6');
    expect(today).toHaveTextContent('6/40 phút');
  });

  it('says that today counts', async () => {
    open(json(200, streak({ todayQualified: true, todayActiveMinutes: 12 })));
    const today = await screen.findByTestId('streak-today');
    expect(today).toHaveTextContent('Hôm nay đã được tính');
    expect(within(today).queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('draws the last year with a legend, and tells about a day on hover and on tap', async () => {
    open(json(200, streak()));
    const chart = await screen.findByRole('img', { name: /Lịch học một năm/ });
    expect(chart).toHaveAccessibleName('Lịch học một năm đến 16/12/2026: 2 ngày học, 1 ngày có học nhưng chưa đủ.');
    expect(chart.querySelectorAll('[data-date]')).toHaveLength(365);
    const legend = screen.getByRole('list', { name: 'Chú thích' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Không học',
      'Có học, chưa đủ',
      'Ngày học',
    ]);
    const cell = chart.querySelector('[data-date="2026-12-15"]')!;
    expect(cell).toHaveAttribute('data-level', 'study');
    fireEvent.pointerOver(cell);
    expect(screen.getByTestId('streak-day')).toHaveTextContent('Thứ Ba, 15/12/2026: ngày học · 10 phút · 12 câu · 1 bài hoàn thành');
    fireEvent.click(chart.querySelector('[data-date="2026-12-13"]')!);
    expect(screen.getByTestId('streak-day')).toHaveTextContent('Chủ Nhật, 13/12/2026: không học');
  });

  it('has the same numbers as a table, newest day first', async () => {
    const user = userEvent.setup();
    open(json(200, streak()));
    await user.click(await screen.findByText('Xem dạng bảng'));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['Chưa đủ', '12', '6', '0', '0'],
      ['Ngày học', '10', '12', '1', '0'],
      ['Ngày học', '31', '40', '0', '3'],
    ]);
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('16/12/2026');
  });

  it('invites a new learner to start', async () => {
    open(json(200, streak({ dayCount: 0, fire: 0, todayActiveMinutes: 0, heatmap: [] })));
    expect(await screen.findByText(/Chưa có ngày học nào/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chọn bài để học' })).toHaveAttribute('href', '/videos');
    expect(screen.getByTestId('streak-today')).toHaveTextContent('Còn 10 phút nữa, hoặc xong một bài.');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('shows an error and loads again', async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderApp(
      '/streak',
      mockBackend({
        'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
        'GET /streak': () => (calls++ === 0 ? problem(503, 'Down') : json(200, streak())),
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được ngày học.');
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByTestId('day-count')).toHaveTextContent('42 ngày');
  });

  it('says that it is loading', async () => {
    renderApp(
      '/streak',
      mockBackend({
        'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
        'GET /streak': () => new Promise<Response>(() => {}),
      }),
    );
    expect(await screen.findByText('Đang tải ngày học…')).toBeInTheDocument();
  });
});
