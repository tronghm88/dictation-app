import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Stats } from '../../api/types';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

const stats = (over: Partial<Stats> = {}): Stats => ({
  from: '2026-11-30',
  to: '2026-12-16',
  sentences: 42,
  avgScore: 67.5,
  avgFirstSubmitAccuracy: 0.8123,
  sentencesWithoutErrorDetails: 0,
  errorTypeShares: [
    { errorType: 'missing_function_word', count: 6, share: 0.6667 },
    { errorType: 'spelling', count: 3, share: 0.3333 },
  ],
  hardestSentences: [
    {
      segmentId: 's-1',
      videoId: 'vid-1',
      videoTitle: 'Small talk',
      idx: 1,
      text: 'She gave up smoking last year.',
      avgScore: 40.5,
      attempts: 2,
      speechRate: 4.25,
    },
    { segmentId: 's-2', videoId: 'vid-2', videoTitle: null, idx: 0, text: 'Hello.', avgScore: 60, attempts: 1, speechRate: 2 },
  ],
  weeklyTrend: [
    { weekStart: '2026-11-30', sentences: 12, avgFirstSubmitAccuracy: 0.7 },
    { weekStart: '2026-12-07', sentences: 0, avgFirstSubmitAccuracy: null },
    { weekStart: '2026-12-14', sentences: 30, avgFirstSubmitAccuracy: 0.86 },
  ],
  ...over,
});

const backend = (...responses: Response[]) =>
  mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], 'GET /stats': responses });

describe('StatsPage (T108, US5)', () => {
  it('shows the period, the totals and the share of each error type as text', async () => {
    renderApp('/stats', backend(json(200, stats())));
    expect(await screen.findByText(/30\/11\/2026 đến 16\/12\/2026/)).toBeInTheDocument();
    const totals = screen.getByRole('group', { name: 'Tổng quan' });
    expect(totals).toHaveTextContent('Số câu đã làm42');
    expect(totals).toHaveTextContent('67,5');
    expect(totals).toHaveTextContent('81,2%');

    const items = within(screen.getByRole('list', { name: 'Tỉ lệ các loại lỗi' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Thiếu từ chức năng');
    expect(items[0]).toHaveTextContent('6 lỗi');
    expect(items[0]).toHaveTextContent('66,7%');
    expect(items[1]).toHaveTextContent('Sai chính tả');
  });

  it('lists the hardest sentences with score, speech rate and a link to the lesson', async () => {
    renderApp('/stats', backend(json(200, stats())));
    const items = within(await screen.findByRole('list', { name: 'Các câu khó nhất' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('She gave up smoking last year.');
    expect(items[0]).toHaveTextContent('Điểm trung bình 40,5');
    expect(items[0]).toHaveTextContent('2 lần làm');
    expect(items[0]).toHaveTextContent('4,3 từ/giây');
    expect(within(items[0]!).getByRole('link', { name: 'Small talk, câu 2' })).toHaveAttribute('href', '/videos/vid-1');
    expect(within(items[1]!).getByRole('link', { name: 'Video, câu 1' })).toHaveAttribute('href', '/videos/vid-2');
  });

  it('draws the weekly trend with a text summary and a table of every week', async () => {
    renderApp('/stats', backend(json(200, stats())));
    expect(
      await screen.findByRole('img', { name: 'Độ chính xác lần kiểm tra đầu theo tuần. Gần nhất: 86% (tuần từ 14/12). Cao nhất: 86%.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Số câu đã làm theo tuần. Gần nhất: 30 (tuần từ 14/12). Cao nhất: 30.' }),
    ).toBeInTheDocument();

    await userEvent.setup().click(screen.getByText('Xem bảng số liệu'));
    const rows = within(screen.getByRole('table', { name: 'Số liệu theo tuần' })).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Tuần từSố câuĐộ chính xác lần đầu',
      '30/11/20261270%',
      '07/12/20260—',
      '14/12/20263086%',
    ]);
  });

  it('says so when there are no errors and no hard sentences', async () => {
    renderApp('/stats', backend(json(200, stats({ errorTypeShares: [], hardestSentences: [] }))));
    expect(await screen.findByText('Không có lỗi nào trong thời gian này.')).toBeInTheDocument();
    expect(screen.getByText('Chưa có câu nào bị trừ điểm.')).toBeInTheDocument();
  });

  it('does not say "no errors" when old sentences have no error details', async () => {
    renderApp('/stats', backend(json(200, stats({ errorTypeShares: [], sentencesWithoutErrorDetails: 7 }))));
    expect(await screen.findByText(/7 câu có lỗi nhưng không có chi tiết/)).toBeInTheDocument();
    expect(screen.queryByText('Không có lỗi nào trong thời gian này.')).not.toBeInTheDocument();
  });

  it('shows an empty state before the first practice', async () => {
    renderApp(
      '/stats',
      backend(
        json(200, stats({ sentences: 0, avgScore: null, avgFirstSubmitAccuracy: null, errorTypeShares: [], hardestSentences: [] })),
      ),
    );
    expect(await screen.findByText(/Chưa có dữ liệu luyện tập/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chọn một bài để luyện' })).toHaveAttribute('href', '/videos');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('shows loading, then an error with a retry', async () => {
    renderApp('/stats', backend(problem(500, 'Boom'), json(200, stats())));
    expect(await screen.findByText('Đang tải thống kê…')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được thống kê.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('She gave up smoking last year.')).toBeInTheDocument();
  });
});
