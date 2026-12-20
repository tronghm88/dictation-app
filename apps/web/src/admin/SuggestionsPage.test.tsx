import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const SID = 'cccccccc-0000-4000-8000-000000000001';
const LIB_ID = 'aaaaaaaa-0000-4000-8000-000000000009';
const CAT = 'bbbbbbbb-0000-4000-8000-000000000001';

const ESTIMATE = {
  level: 'B1',
  confidence: 'high',
  reasons: ['Tốc độ nói vừa phải'],
  hardWords: ['commute'],
  metrics: { wpm: 130, meanWords: 9, unclearShare: 0.01, words: 900 },
  promptVersion: 'level-v1',
  model: 'local-model',
  createdAt: '2026-12-12T08:00:00Z',
};

const suggestion = (over: Record<string, unknown> = {}) => ({
  id: SID,
  status: 'pending',
  createdAt: '2026-12-12T08:00:00Z',
  learner: 'ne***@example.com',
  lesson: {
    id: 'v-1',
    title: 'My commute',
    source: 'audio',
    durationS: 95,
    ...((over.lesson as object) ?? {}),
  },
  levelEstimate: ESTIMATE,
  ...over,
});

function renderAt(path: string, routes: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/suggestions': [json(200, { items: [suggestion()], pendingCount: 1 })],
    [`GET /admin/suggestions/${SID}`]: [
      json(200, {
        ...suggestion(),
        sentences: [
          { idx: 1, text: 'I take the bus.', translationVi: 'Tôi đi xe buýt.' },
          { idx: 0, text: 'Every morning.', translationVi: null },
        ],
      }),
    ],
    'GET /admin/categories': [
      json(200, { items: [{ id: CAT, name: 'Daily life', position: 0, lessonCount: 0 }] }),
    ],
    'GET /admin/tags': [json(200, { items: [] })],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(path, fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, i]) => (i as RequestInit).method === method && String(u).split('?')[0] === path,
  );
const bodyOf = (call: unknown[] | undefined) => JSON.parse(String((call?.[1] as RequestInit).body));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SuggestionsPage (spec 004 US4, T053)', () => {
  it('lists pending suggestions with title, type, length, masked learner, suggested level and date', async () => {
    const { fetch } = renderAt('/admin/suggestions');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Đề xuất của người học' }),
    ).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: 'My commute' });
    const tr = link.closest('tr')!;
    expect(within(tr).getByText('Audio')).toBeInTheDocument();
    expect(within(tr).getByText('1:35')).toBeInTheDocument();
    expect(within(tr).getByText('ne***@example.com')).toBeInTheDocument();
    expect(within(tr).getByText('B1')).toBeInTheDocument();
    expect(within(tr).getByText('Chờ duyệt')).toBeInTheDocument();
    expect(screen.getByText('Đang chờ duyệt: 1')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/admin/suggestions?status=pending')).toBe(true);
  });

  it('shows each status as a badge with a semantic tone, an icon and its text (admin design system)', async () => {
    renderAt('/admin/suggestions');
    const link = await screen.findByRole('link', { name: 'My commute' });
    const badge = within(link.closest('tr')!).getByText('Chờ duyệt');
    expect(badge).toHaveAttribute('data-tone', 'warning');
    expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('asks the api for another status', async () => {
    const { fetch } = renderAt('/admin/suggestions');
    const u = userEvent.setup();
    await screen.findByRole('link', { name: 'My commute' });
    await u.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái' }), 'rejected');
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => url === '/api/admin/suggestions?status=rejected')).toBe(true),
    );
  });
});

describe('SuggestionPage (spec 004 US4, US6, US7; T053)', () => {
  it('opens from the list and shows the sentences in order and the suggested level', async () => {
    renderAt('/admin/suggestions');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('link', { name: 'My commute' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'My commute' })).toBeInTheDocument();
    const items = within(screen.getByRole('list', { name: 'Các câu trong bài' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Every morning.');
    expect(items[1]).toHaveTextContent('Tôi đi xe buýt.');
    expect(screen.getByRole('heading', { name: 'Trình độ gợi ý: B1' })).toBeInTheDocument();
  });

  it('approves with category, level (from the suggestion) and tags in one step', async () => {
    const { fetch } = renderAt(`/admin/suggestions/${SID}`, {
      [`POST /admin/suggestions/${SID}/approve`]: [json(200, { libraryVideoId: LIB_ID, autoRejected: 1 })],
    });
    const u = userEvent.setup();
    await screen.findByRole('heading', { level: 1, name: 'My commute' });
    await screen.findByRole('option', { name: 'Daily life' });
    await u.selectOptions(screen.getByRole('combobox', { name: 'Chủ đề' }), CAT);
    await u.click(screen.getByRole('button', { name: 'Dùng trình độ này' }));
    await u.type(screen.getByLabelText('Thẻ (tối đa 10)'), 'Commute{Enter}');
    await u.click(screen.getByRole('button', { name: 'Duyệt vào thư viện' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Đã thêm vào thư viện. 1 đề xuất khác của cùng video đã bị từ chối.');
    expect(within(status).getByRole('link', { name: 'Mở bài trong thư viện' })).toHaveAttribute(
      'href',
      `/admin/library/${LIB_ID}`,
    );
    expect(bodyOf(calls(fetch, 'POST', `/api/admin/suggestions/${SID}/approve`)[0])).toEqual({
      categoryId: CAT,
      cefrLevel: 'B1',
      tags: ['commute'],
    });
  });

  it('rejects after confirmation', async () => {
    const { fetch } = renderAt(`/admin/suggestions/${SID}`, {
      [`POST /admin/suggestions/${SID}/reject`]: [json(200, {})],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Từ chối' }));
    const dialog = screen.getByRole('dialog');
    expect(calls(fetch, 'POST', `/api/admin/suggestions/${SID}/reject`)).toHaveLength(0);
    await u.click(within(dialog).getByRole('button', { name: 'Từ chối' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã từ chối đề xuất.');
    expect(calls(fetch, 'POST', `/api/admin/suggestions/${SID}/reject`)).toHaveLength(1);
  });

  it('shows status_changed and already_in_library', async () => {
    renderAt(`/admin/suggestions/${SID}`, {
      [`POST /admin/suggestions/${SID}/approve`]: [
        codedProblem(409, 'status_changed'),
        codedProblem(409, 'already_in_library'),
      ],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Duyệt vào thư viện' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Đề xuất này vừa được xử lý.');
    await u.click(screen.getByRole('button', { name: 'Duyệt vào thư viện' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Video này đã có trong thư viện.'),
    );
  });

  it('shows the decided status as a success badge with an icon (admin design system)', async () => {
    renderAt(`/admin/suggestions/${SID}`, {
      [`GET /admin/suggestions/${SID}`]: [
        json(200, { ...suggestion({ status: 'approved' }), sentences: [] }),
      ],
    });
    const badge = await screen.findByText('Đã duyệt');
    expect(badge).toHaveAttribute('data-tone', 'success');
    expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('has no decision actions on a decided suggestion', async () => {
    renderAt(`/admin/suggestions/${SID}`, {
      [`GET /admin/suggestions/${SID}`]: [
        json(200, { ...suggestion({ status: 'approved' }), sentences: [] }),
      ],
    });
    expect(await screen.findByText('Đã duyệt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Duyệt vào thư viện' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Từ chối' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dùng trình độ này' })).not.toBeInTheDocument();
  });
});
