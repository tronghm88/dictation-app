import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Report } from '../../api/types';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

const report = (over: Partial<Report> = {}): Report => ({
  id: 'r-1',
  scope: 'week',
  periodStart: '2026-12-07',
  periodEnd: '2026-12-13',
  videoId: null,
  videoTitle: null,
  locale: 'vi',
  aiStatus: 'ready',
  insights: [
    { code: 'PRACTISE_AGAIN', source: 'rule', section: 'recommendations', text: 'Hãy luyện lại 2 câu.' },
    { code: 'ACCURACY_UP', source: 'rule', section: 'comparison', text: 'Độ chính xác tăng 8%.' },
    { code: 'CONFUSES_SOUND_ALIKE', source: 'ai', section: 'mistakes', text: 'their → there (5 lần).' },
    { code: 'CONSISTENT', source: 'rule', section: 'strengths', text: 'Bạn học đều 5 ngày.' },
  ],
  practiceSentences: [{ segmentId: 's-1', videoId: 'vid-1', idx: 3, text: 'She picked it up.' }],
  input: {},
  provider: 'anthropic',
  model: 'model-x',
  promptVersion: 'report-v1',
  createdAt: '2026-12-14T00:30:00Z',
  ...over,
});

const backend = (...responses: Response[]) =>
  mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], 'GET /reports': responses });
const reportCalls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/reports'));

describe('ReportsPage (T125, US6)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('groups the insights by section in a fixed order and marks those of the AI', async () => {
    renderApp('/reports', backend(json(200, [report()])));
    const item = await screen.findByRole('article', { name: 'Báo cáo tuần 07/12/2026 – 13/12/2026' });
    expect(within(item).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Điểm mạnh',
      'Lỗi hay lặp lại',
      'So với trước đó',
      'Gợi ý',
      'Câu nên luyện lại',
    ]);
    const mistakes = within(item).getByRole('list', { name: 'Lỗi hay lặp lại' });
    expect(mistakes).toHaveTextContent('their → there (5 lần).');
    expect(mistakes).toHaveTextContent('AI');
    expect(within(item).getByRole('list', { name: 'Điểm mạnh' })).not.toHaveTextContent('AI');
    const sentences = within(item).getByRole('list', { name: 'Câu nên luyện lại' });
    expect(sentences).toHaveTextContent('She picked it up.');
    expect(within(sentences).getByRole('link', { name: 'Mở bài, câu 4' })).toHaveAttribute('href', '/videos/vid-1');
  });

  it('marks the language of the report text', async () => {
    renderApp('/reports', backend(json(200, [report({ locale: 'en' })])));
    expect((await screen.findByText('Bạn học đều 5 ngày.')).closest('[lang]')).toHaveAttribute('lang', 'en');
  });

  it('names lesson and month reports, also when the lesson is gone', async () => {
    renderApp(
      '/reports',
      backend(
        json(200, [
          report({ id: 'a', scope: 'lesson', videoId: 'vid-1', videoTitle: 'Small talk' }),
          report({ id: 'b', scope: 'lesson' }),
          report({ id: 'c', scope: 'month', periodStart: '2026-11-01', periodEnd: '2026-11-30' }),
        ]),
      ),
    );
    const first = await screen.findByRole('article', { name: 'Báo cáo bài học: Small talk' });
    expect(within(first).getByRole('link', { name: 'Mở bài học' })).toHaveAttribute('href', '/videos/vid-1');
    const gone = screen.getByRole('article', { name: 'Báo cáo bài học: không còn xem được' });
    expect(within(gone).queryByRole('link', { name: 'Mở bài học' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Báo cáo tháng 11/2026' })).toBeInTheDocument();
  });

  it.each<[string, Partial<Report>, string]>([
    ['pending', { aiStatus: 'pending', insights: [] }, 'Nhận xét của AI đang được chuẩn bị và sẽ tự hiện ở đây.'],
    ['ready', {}, 'Có nhận xét của AI (anthropic, model-x).'],
    ['ready without AI insights', { insights: [] }, 'AI không có nhận xét thêm.'],
    ['unavailable', { aiStatus: 'unavailable' }, 'Không lấy được nhận xét của AI. Các nhận xét còn lại vẫn đầy đủ.'],
    ['disabled', { aiStatus: 'disabled' }, 'Nhận xét của AI đang tắt. Các nhận xét còn lại vẫn đầy đủ.'],
  ])('explains the AI status %s', async (_name, over, note) => {
    renderApp('/reports', backend(json(200, [report(over)])));
    expect(await screen.findByText(note)).toBeInTheDocument();
  });

  it('says nothing about AI when a limit left the report without AI comments (spec 013 FR-007)', async () => {
    renderApp('/reports', backend(json(200, [report({ aiStatus: 'limit', insights: [] })])));
    const article = await screen.findByRole('article');
    expect(article).not.toHaveTextContent(/nhận xét của AI|AI không/i);
    expect(article.querySelector('p:empty')).toBeNull();
  });

  it('filters by scope and keeps the filter in the address', async () => {
    const fetch = backend(json(200, [report()]));
    const { router } = renderApp('/reports', fetch);
    const filter = await screen.findByRole('group', { name: 'Loại báo cáo' });
    expect(within(filter).getByRole('button', { name: 'Tất cả' })).toHaveAttribute('aria-pressed', 'true');
    expect(reportCalls(fetch).at(-1)).toBe('/api/reports');

    await userEvent.setup().click(within(filter).getByRole('button', { name: 'Tháng' }));
    expect(await screen.findByRole('button', { name: 'Tháng', pressed: true })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?scope=month');
    expect(reportCalls(fetch).at(-1)).toBe('/api/reports?scope=month');
  });

  it('ignores an unknown scope in the address', async () => {
    const fetch = backend(json(200, []));
    renderApp('/reports?scope=year', fetch);
    expect(await screen.findByText(/Chưa có báo cáo nào/)).toBeInTheDocument();
    expect(reportCalls(fetch).at(-1)).toBe('/api/reports');
  });

  it('looks again every 30 s while a report is pending, then stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = backend(json(200, [report({ aiStatus: 'pending', insights: [] })]), json(200, [report()]));
    renderApp('/reports', fetch);
    await screen.findByText(/đang được chuẩn bị/);
    const before = reportCalls(fetch).length;
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(reportCalls(fetch)).toHaveLength(before);
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(await screen.findByText(/Có nhận xét của AI/)).toBeInTheDocument();
    const after = reportCalls(fetch).length;
    expect(after).toBe(before + 1);
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(reportCalls(fetch)).toHaveLength(after);
  });

  it('shows an empty state', async () => {
    renderApp('/reports', backend(json(200, [])));
    expect(await screen.findByText(/Chưa có báo cáo nào/)).toBeInTheDocument();
  });

  it('shows loading, then an error with a retry', async () => {
    renderApp('/reports', backend(problem(500, 'Boom'), json(200, [report()])));
    expect(await screen.findByText('Đang tải báo cáo…')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được báo cáo.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('article')).toBeInTheDocument();
  });
});
