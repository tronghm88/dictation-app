import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../test/renderApp';

/** Spec 006 US3 (T070): imports list with the "read a playlist / channel" form. */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const BIZ = 'bbbbbbbb-0000-4000-8000-000000000001';
const NEW_ID = 'cccccccc-0000-4000-8000-000000000009';
const ACTIVE_ID = 'cccccccc-0000-4000-8000-000000000008';
const CATEGORIES = { items: [{ id: BIZ, name: 'Business', position: 0, lessonCount: 3 }] };

function importDto(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cccccccc-0000-4000-8000-000000000001',
    sourceKind: 'playlist',
    sourceUrl: 'https://www.youtube.com/playlist?list=PL123',
    title: 'TED Talks',
    category: { id: BIZ, name: 'Business' },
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

const STATES: [string, Record<string, unknown>, string][] = [
  [
    'i1',
    { state: 'listing', title: null, sourceUrl: 'https://www.youtube.com/@kenh-a' },
    'Đang đọc danh sách',
  ],
  ['i2', { state: 'list_failed', title: 'Hỏng' }, 'Không đọc được'],
  ['i3', { state: 'awaiting_confirmation', title: 'Chờ' }, 'Chờ xác nhận'],
  ['i4', { state: 'queued', queuePosition: 2, title: 'Hàng chờ' }, 'Đang chờ (vị trí 2)'],
  ['i5', { state: 'running', title: 'Chạy' }, 'Đang nhập'],
  ['i6', { state: 'paused', title: 'Dừng' }, 'Tạm dừng'],
  ['i7', { state: 'done', title: 'Xong rồi' }, 'Xong'],
  ['i8', { state: 'cancelled', title: 'Bỏ' }, 'Đã huỷ'],
];

const LIST = {
  items: STATES.map(([id, o]) => importDto({ id, ...o })),
  playlistDailyBudget: 10,
  playlistUsedToday: 4,
};

function renderImports(routes: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/reports/count': [json(200, { open: 0 })],
    'GET /admin/categories': [json(200, CATEGORIES)],
    'GET /admin/playlist-imports': [json(200, LIST)],
    [`GET /admin/playlist-imports/${NEW_ID}`]: [
      json(200, { import: importDto({ id: NEW_ID, state: 'listing' }), items: [], total: 0 }),
    ],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp('/admin/imports', fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(([u, i]) => (i as RequestInit).method === method && u === path);
const bodyOf = (call: unknown[] | undefined) => JSON.parse(String((call?.[1] as RequestInit).body));

async function fill(u: ReturnType<typeof userEvent.setup>, url: string) {
  await u.type(await screen.findByLabelText('Link playlist hoặc kênh YouTube'), url);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ImportsPage (spec 006 US3, T070)', () => {
  it('has the title, the help text and the budget line', async () => {
    renderImports();
    expect(await screen.findByRole('heading', { level: 1, name: 'Nhập từ YouTube' })).toBeInTheDocument();
    expect(screen.getByLabelText('Link playlist hoặc kênh YouTube')).toHaveAccessibleDescription(
      'Ví dụ: youtube.com/playlist?list=… hoặc youtube.com/@ten-kenh',
    );
    expect(
      await screen.findByText(
        'Mỗi ngày nhập tối đa 10 video từ playlist (hôm nay đã dùng 4). Đổi trên server.',
      ),
    ).toBeInTheDocument();
  });

  it('shows "Chủ đề đã xoá" for a finished import whose category was removed', async () => {
    renderImports({
      'GET /admin/playlist-imports': [
        json(200, { ...LIST, items: [importDto({ id: ACTIVE_ID, state: 'done', category: null })] }),
      ],
    });
    expect(await screen.findByText('Chủ đề đã xoá')).toBeInTheDocument();
  });

  it('has a required category select with the first and last options of ui-text', async () => {
    renderImports();
    const select = await screen.findByLabelText('Chủ đề (bắt buộc)');
    await within(select).findByRole('option', { name: 'Business' });
    const options = within(select).getAllByRole('option');
    expect(options[0]).toHaveTextContent('— Chọn chủ đề —');
    expect(options[options.length - 1]).toHaveTextContent('+ Tạo chủ đề mới…');
  });

  it('refuses to submit without a category', async () => {
    const { fetch } = renderImports();
    const u = userEvent.setup();
    await fill(u, 'https://www.youtube.com/playlist?list=PL1');
    await u.click(screen.getByRole('button', { name: 'Đọc danh sách' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chọn chủ đề cho import này.');
    expect(calls(fetch, 'POST', '/api/admin/playlist-imports')).toHaveLength(0);
  });

  it('sends categoryId and opens the new import', async () => {
    const { fetch, router } = renderImports({
      'POST /admin/playlist-imports': [json(201, importDto({ id: NEW_ID, state: 'listing' }))],
    });
    const u = userEvent.setup();
    await fill(u, ' https://www.youtube.com/playlist?list=PL1 ');
    const select = screen.getByLabelText('Chủ đề (bắt buộc)');
    await within(select).findByRole('option', { name: 'Business' });
    await u.selectOptions(select, 'Business');
    await u.click(screen.getByRole('button', { name: 'Đọc danh sách' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/imports/${NEW_ID}`));
    expect(bodyOf(calls(fetch, 'POST', '/api/admin/playlist-imports')[0])).toEqual({
      url: 'https://www.youtube.com/playlist?list=PL1',
      categoryId: BIZ,
    });
  });

  it('"+ Tạo chủ đề mới…" shows the name field and sends newCategoryName', async () => {
    const { fetch } = renderImports({
      'POST /admin/playlist-imports': [json(201, importDto({ id: NEW_ID, state: 'listing' }))],
    });
    const u = userEvent.setup();
    await fill(u, 'https://www.youtube.com/@kenh-moi');
    expect(screen.queryByLabelText('Tên chủ đề mới')).not.toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Chủ đề (bắt buộc)'), '+ Tạo chủ đề mới…');
    await u.type(screen.getByLabelText('Tên chủ đề mới'), ' Kênh mới ');
    await u.click(screen.getByRole('button', { name: 'Đọc danh sách' }));
    await waitFor(() => expect(calls(fetch, 'POST', '/api/admin/playlist-imports')).toHaveLength(1));
    expect(bodyOf(calls(fetch, 'POST', '/api/admin/playlist-imports')[0])).toEqual({
      url: 'https://www.youtube.com/@kenh-moi',
      newCategoryName: 'Kênh mới',
    });
  });

  it('shows not_a_list', async () => {
    renderImports({ 'POST /admin/playlist-imports': [codedProblem(422, 'not_a_list')] });
    const u = userEvent.setup();
    await fill(u, 'https://www.youtube.com/watch?v=abcdefghijk');
    const select = screen.getByLabelText('Chủ đề (bắt buộc)');
    await within(select).findByRole('option', { name: 'Business' });
    await u.selectOptions(select, 'Business');
    await u.click(screen.getByRole('button', { name: 'Đọc danh sách' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Link này không phải playlist hoặc kênh YouTube.',
    );
  });

  it('shows import_already_active with a link "Mở import"', async () => {
    renderImports({
      'POST /admin/playlist-imports': [codedProblem(409, 'import_already_active', { importId: ACTIVE_ID })],
    });
    const u = userEvent.setup();
    await fill(u, 'https://www.youtube.com/playlist?list=PL1');
    const select = screen.getByLabelText('Chủ đề (bắt buộc)');
    await within(select).findByRole('option', { name: 'Business' });
    await u.selectOptions(select, 'Business');
    await u.click(screen.getByRole('button', { name: 'Đọc danh sách' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Danh sách này đang được nhập.');
    expect(within(alert).getByRole('link', { name: 'Mở import' })).toHaveAttribute(
      'href',
      `/admin/imports/${ACTIVE_ID}`,
    );
  });

  it('lists the imports with the columns and the state badges of ui-text', async () => {
    renderImports();
    const table = await screen.findByRole('table');
    const heads = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads).toEqual(['Nguồn', 'Chủ đề', 'Trạng thái', 'Tiến độ', 'Dự kiến xong']);
    for (const [id, o, label] of STATES) {
      const name = (o.title as string | null) ?? (o.sourceUrl as string);
      const link = within(table).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `/admin/imports/${id}`);
      const row = link.closest('tr')!;
      const badge = within(row).getByText(label);
      expect(badge.querySelector('svg')).not.toBeNull();
    }
    const running = within(table).getByRole('link', { name: 'Chạy' }).closest('tr')!;
    expect(within(running).getByText('12/45')).toBeInTheDocument();
    expect(within(running).getByText('28/12/2026')).toBeInTheDocument();
  });
});
