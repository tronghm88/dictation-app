import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, mockBackend, problem, renderApp } from '../test/renderApp';

/** Fast change 20261225-073446: the admin's read-only job queue page. */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };

/** A local time, so the expected "dd/MM HH:mm" text does not depend on the machine time zone. */
const local = (y: number, mo: number, d: number, h: number, mi: number) =>
  new Date(y, mo - 1, d, h, mi).toISOString();

const job = (over: Record<string, unknown>) => ({
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  type: 'create_quiz',
  owner: 'library',
  title: 'Coffee and climate',
  stage: null,
  attempts: 0,
  playlist: false,
  deviceName: null,
  createdAt: local(2026, 12, 25, 6, 0),
  lockedAt: null,
  ...over,
});

function renderJobs(body: unknown) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/reports/count': [json(200, { open: 0 })],
    'GET /admin/jobs': [json(200, body)],
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp('/admin/jobs', fetch) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('JobsPage (fast 20261225-073446)', () => {
  it('shows the empty state and today\'s count against the cap', async () => {
    renderJobs({ processing: [], queued: [], queuedTotal: 0, today: { claimed: 18, cap: 50 } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Hàng đợi xử lý' })).toBeInTheDocument();
    expect(await screen.findByText('Không có job nào đang chạy hoặc đang chờ.')).toBeInTheDocument();
    expect(screen.getByText('Hôm nay: 18 / 50 job')).toBeInTheDocument();
  });

  it('fast 20261225-121500: shows "không giới hạn" when there is no daily cap', async () => {
    renderJobs({ processing: [], queued: [], queuedTotal: 0, today: { claimed: 18, cap: null } });
    expect(await screen.findByText('Hôm nay: 18 job (không giới hạn)')).toBeInTheDocument();
  });

  it('lists the processing job with its device and stage, and the queue with positions', async () => {
    renderJobs({
      processing: [
        job({
          id: 'aaaaaaaa-0000-4000-8000-000000000010',
          stage: 'writing_quiz',
          attempts: 1,
          deviceName: 'Mac mini',
          lockedAt: local(2026, 12, 25, 6, 40),
        }),
      ],
      queued: [
        job({ id: 'aaaaaaaa-0000-4000-8000-000000000011', title: 'Weather report' }),
        job({
          id: 'aaaaaaaa-0000-4000-8000-000000000012',
          type: 'list_youtube_source',
          title: 'Morning news',
        }),
        job({
          id: 'aaaaaaaa-0000-4000-8000-000000000013',
          type: 'transcribe_audio',
          owner: 'learner',
          title: null,
        }),
        job({ id: 'aaaaaaaa-0000-4000-8000-000000000014', type: 'transcribe', title: null, playlist: true }),
      ],
      queuedTotal: 4,
      today: { claimed: 18, cap: 50 },
    });

    const running = await screen.findByRole('table', { name: 'Đang xử lý' });
    const row = within(running).getAllByRole('row')[1]!;
    expect(within(row).getByText('Tạo câu hỏi nghe hiểu')).toBeInTheDocument();
    expect(within(row).getByText('Coffee and climate')).toBeInTheDocument();
    expect(within(row).getByText('writing_quiz')).toBeInTheDocument();
    expect(within(row).getByText('Mac mini')).toBeInTheDocument();
    expect(within(row).getByText('25/12 06:40')).toBeInTheDocument();

    expect(screen.getByText('4 job đang chờ')).toBeInTheDocument();
    const queue = screen.getByRole('table', { name: 'Đang chờ' });
    const rows = within(queue).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['1', '2', '3', '4']);
    expect(within(rows[1]!).getByText('Đọc danh sách YouTube')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Morning news')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Bài của người dùng')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('(chưa có tiêu đề)')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Video playlist')).toBeInTheDocument();
  });

  it('says when only the first part of a long queue is listed', async () => {
    renderJobs({
      processing: [],
      queued: [job({})],
      queuedTotal: 120,
      today: { claimed: 50, cap: 50 },
    });
    expect(await screen.findByText('120 job đang chờ')).toBeInTheDocument();
    expect(screen.getByText('Chỉ hiện 1 job đầu tiên.')).toBeInTheDocument();
  });

  it('shows an error when the queue cannot be loaded', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'GET /admin/session': [json(200, SESSION)],
      'GET /admin/reports/count': [json(200, { open: 0 })],
      'GET /admin/jobs': [problem(500, 'Internal Server Error')],
    });
    vi.stubGlobal('fetch', fetch);
    renderApp('/admin/jobs', fetch);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được hàng đợi. Hãy thử lại.');
  });
});
