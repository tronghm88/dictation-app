import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

/** Spec 006 US3 (T071): one import, its confirm step, actions and items. */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const ID = 'cccccccc-0000-4000-8000-000000000001';
const VIDEO = 'dddddddd-0000-4000-8000-000000000001';
const BASE = `/admin/playlist-imports/${ID}`;

function importDto(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    sourceKind: 'playlist',
    sourceUrl: 'https://www.youtube.com/playlist?list=PL123',
    title: 'TED Talks',
    category: { id: 'bbbbbbbb-0000-4000-8000-000000000001', name: 'Business' },
    state: 'running',
    listError: null,
    counts: {
      found: 50,
      toAdd: 45,
      waiting: 30,
      processing: 1,
      ready: 12,
      failed: 2,
      leftOut: 5,
      dropped: 0,
    },
    leftOutByReason: { already_in_library: 5 },
    truncated: false,
    queuePosition: null,
    expectedStart: '2026-12-24',
    expectedEnd: '2026-12-28',
    createdAt: '2026-12-23T08:00:00.000Z',
    confirmedAt: '2026-12-23T08:10:00.000Z',
    finishedAt: null,
    hasUnseenFailures: false,
    ...overrides,
  };
}

const item = (position: number, overrides: Record<string, unknown> = {}) => ({
  position,
  youtubeId: `vid${String(position).padStart(8, '0')}`,
  title: `Video ${position}`,
  durationS: 605,
  state: 'waiting',
  reasonCode: null,
  reason: null,
  videoId: null,
  ...overrides,
});

const ITEMS = [
  item(1, { state: 'ready', videoId: VIDEO }),
  item(2, { state: 'left_out', reasonCode: 'already_in_library' }),
  item(3, { state: 'left_out', reasonCode: 'members_only' }),
  item(4, { state: 'failed', reasonCode: 'download_failed', reason: 'Tải video không được.' }),
  item(5),
];

const page = (imp: Record<string, unknown>, items: unknown[] = ITEMS, total = items.length) =>
  json(200, { import: imp, items, total });

function renderImport(routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/reports/count': [json(200, { open: 0 })],
    'GET /admin/playlist-imports': [json(200, { items: [], playlistDailyBudget: 10, playlistUsedToday: 0 })],
    'GET /admin/dashboard/warnings': [json(200, { items: [] })],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(`/admin/imports/${ID}`, fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, i]) => (i as RequestInit).method === method && String(u).split('?')[0] === `/api${path}`,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ImportPage (spec 006 US3, T071)', () => {
  it('shows the confirm step; "Bắt đầu nhập" confirms', async () => {
    const waiting = importDto({ state: 'awaiting_confirmation', confirmedAt: null });
    const { fetch } = renderImport({
      [`GET ${BASE}`]: [page(waiting), page(importDto({ state: 'queued', queuePosition: 1 }))],
      [`POST ${BASE}/confirm`]: [json(200, importDto({ state: 'queued', queuePosition: 1 }))],
    });
    const u = userEvent.setup();
    expect(await screen.findByRole('heading', { level: 1, name: 'TED Talks' })).toBeInTheDocument();
    expect(
      await screen.findByText(
        'Tìm thấy 50 video. Sẽ thêm 45, bỏ qua 5. Dự kiến 5 ngày (xong khoảng 28/12/2026).',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạm dừng' })).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Bắt đầu nhập' }));
    await waitFor(() => expect(calls(fetch, 'POST', `${BASE}/confirm`)).toHaveLength(1));
    expect(await screen.findByText('Đang chờ (vị trí 1)')).toBeInTheDocument();
  });

  it('"Huỷ bỏ" on the confirm step deletes the import and goes back to the list', async () => {
    const { fetch, router } = renderImport({
      [`GET ${BASE}`]: [page(importDto({ state: 'awaiting_confirmation', confirmedAt: null }))],
      [`DELETE ${BASE}`]: [noContent()],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Huỷ bỏ' }));
    await waitFor(() => expect(calls(fetch, 'DELETE', BASE)).toHaveLength(1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/imports'));
  });

  it('shows "Chủ đề đã xoá" when the category of a finished import was removed', async () => {
    renderImport({ [`GET ${BASE}`]: [page(importDto({ state: 'done', category: null }))] });
    expect(await screen.findByText('Chủ đề đã xoá')).toBeInTheDocument();
  });

  it('shows the truncated note', async () => {
    renderImport({
      [`GET ${BASE}`]: [
        page(
          importDto({
            state: 'awaiting_confirmation',
            truncated: true,
            counts: {
              found: 200,
              toAdd: 190,
              waiting: 0,
              processing: 0,
              ready: 0,
              failed: 0,
              leftOut: 10,
              dropped: 0,
            },
          }),
        ),
      ],
    });
    expect(await screen.findByText('Danh sách có hơn 200 video; chỉ lấy 200 video đầu.')).toBeInTheDocument();
  });

  it('pauses and resumes', async () => {
    const { fetch } = renderImport({
      [`GET ${BASE}`]: [page(importDto()), page(importDto({ state: 'paused' })), page(importDto())],
      [`POST ${BASE}/pause`]: [json(200, importDto({ state: 'paused' }))],
      [`POST ${BASE}/resume`]: [json(200, importDto())],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Tạm dừng' }));
    await waitFor(() => expect(calls(fetch, 'POST', `${BASE}/pause`)).toHaveLength(1));
    await u.click(await screen.findByRole('button', { name: 'Tiếp tục' }));
    await waitFor(() => expect(calls(fetch, 'POST', `${BASE}/resume`)).toHaveLength(1));
  });

  it('cancels only after the confirm dialog', async () => {
    const { fetch } = renderImport({
      [`GET ${BASE}`]: [page(importDto()), page(importDto({ state: 'cancelled' }))],
      [`POST ${BASE}/cancel`]: [json(200, importDto({ state: 'cancelled' }))],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Huỷ import' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      'Huỷ import? Các bài đã tạo vẫn ở trong thư viện; video đang chờ sẽ bị bỏ.',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls(fetch, 'POST', `${BASE}/cancel`)).toHaveLength(0);

    await u.click(screen.getByRole('button', { name: 'Huỷ import' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ import' }));
    await waitFor(() => expect(calls(fetch, 'POST', `${BASE}/cancel`)).toHaveLength(1));
    expect(await screen.findByText('Đã huỷ')).toBeInTheDocument();
  });

  it('shows the paused-at-head note', async () => {
    renderImport({ [`GET ${BASE}`]: [page(importDto({ state: 'paused', queuePosition: 1 }))] });
    expect(
      await screen.findByText('Import này đang tạm dừng nên các import sau phải chờ.'),
    ).toBeInTheDocument();
  });

  it('shows list_failed with its error and only the delete action', async () => {
    renderImport({
      [`GET ${BASE}`]: [page(importDto({ state: 'list_failed', listError: 'Playlist riêng tư.' }), [], 0)],
    });
    expect(await screen.findByText('Playlist riêng tư.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Huỷ bỏ' })).toBeInTheDocument();
    for (const name of ['Tạm dừng', 'Tiếp tục', 'Huỷ import', 'Bắt đầu nhập']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('lists the items with their state, left-out reasons and library links', async () => {
    renderImport({ [`GET ${BASE}`]: [page(importDto())] });
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'Video 1' })).toHaveAttribute(
      'href',
      `/admin/library/${VIDEO}`,
    );
    expect(within(table).queryByRole('link', { name: 'Video 5' })).not.toBeInTheDocument();
    expect(within(table).getByText('Đã có trong thư viện')).toBeInTheDocument();
    expect(within(table).getByText('Chỉ cho hội viên')).toBeInTheDocument();
    expect(within(table).getByText('Tải video không được.')).toBeInTheDocument();
    const failed = within(table).getByText('Video 4').closest('tr')!;
    expect(within(failed).getByText('Lỗi').querySelector('svg')).not.toBeNull();
  });

  it('filters the items by state and pages them (50 per page)', async () => {
    const { fetch } = renderImport({ [`GET ${BASE}`]: [page(importDto(), ITEMS, 120)] });
    const u = userEvent.setup();
    await screen.findByRole('table');
    await u.selectOptions(screen.getByLabelText('Trạng thái'), 'Bỏ qua');
    await waitFor(() =>
      expect(calls(fetch, 'GET', BASE).some(([url]) => String(url).includes('state=left_out'))).toBe(true),
    );
    expect(screen.getByText('Trang 1 / 3')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() =>
      expect(
        calls(fetch, 'GET', BASE).some(
          ([url]) => /state=left_out/.test(String(url)) && /page=2/.test(String(url)),
        ),
      ).toBe(true),
    );
  });

  it('marks the failures as seen once when opened with unseen failures', async () => {
    const { fetch } = renderImport({
      [`GET ${BASE}`]: [page(importDto({ hasUnseenFailures: true })), page(importDto())],
      [`POST ${BASE}/failures-seen`]: [noContent()],
    });
    await screen.findByRole('table');
    await waitFor(() => expect(calls(fetch, 'POST', `${BASE}/failures-seen`)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls(fetch, 'POST', `${BASE}/failures-seen`)).toHaveLength(1);
  });

  it('does not mark failures as seen when there are none unseen', async () => {
    const { fetch } = renderImport({ [`GET ${BASE}`]: [page(importDto())] });
    await screen.findByRole('table');
    await new Promise((r) => setTimeout(r, 50));
    expect(calls(fetch, 'POST', `${BASE}/failures-seen`)).toHaveLength(0);
  });
});
