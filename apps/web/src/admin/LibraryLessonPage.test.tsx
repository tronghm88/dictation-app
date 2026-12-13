import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const CAT_BIZ = 'bbbbbbbb-0000-4000-8000-000000000001';
const CAT_TRAVEL = 'bbbbbbbb-0000-4000-8000-000000000002';

const ESTIMATE = {
  level: 'B2',
  confidence: 'medium',
  reasons: ['Nói nhanh', 'Nhiều từ chuyên ngành'],
  hardWords: ['negotiate', 'leverage'],
  metrics: { wpm: 152.1, meanWords: 11.8, unclearShare: 0.04, words: 4210 },
  promptVersion: 'level-v1',
  model: 'local-model',
  createdAt: '2026-12-12T08:00:00Z',
};

const detail = (over: Record<string, unknown> = {}) => ({
  id: ID,
  title: 'Job interview basics',
  source: 'youtube',
  durationS: 612.4,
  status: 'ready',
  origin: 'admin_link',
  movedFrom: null,
  category: null,
  cefrLevel: null,
  tags: ['interview'],
  levelEstimate: ESTIMATE,
  learnersStarted: 3,
  createdAt: '2026-12-12T08:00:00Z',
  removedAt: null,
  sentences: [{ idx: 0, text: 'Good morning.', translationVi: 'Chào buổi sáng.' }],
  ...over,
});

const CATEGORIES = {
  items: [
    { id: CAT_BIZ, name: 'Business', position: 0, lessonCount: 2 },
    { id: CAT_TRAVEL, name: 'Travel', position: 1, lessonCount: 0 },
  ],
};

function renderLesson(routes: Parameters<typeof mockBackend>[0] = {}, item = detail()) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    [`GET /admin/library/${ID}`]: [json(200, item)],
    'GET /admin/library': [json(200, { items: [], page: 1, pageSize: 50, total: 0 })],
    'GET /admin/categories': [json(200, CATEGORIES)],
    'GET /admin/tags': [json(200, { items: ['job interview', 'jobs'] })],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp(`/admin/library/${ID}`, fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, i]) => (i as RequestInit).method === method && String(u).split('?')[0] === path,
  );
const bodyOf = (call: unknown[] | undefined) => JSON.parse(String((call?.[1] as RequestInit).body));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LibraryLessonPage meta editor (spec 004 US6, T059)', () => {
  it('saves category, level and normalised tags', async () => {
    const { fetch } = renderLesson({
      [`PUT /admin/library/${ID}/meta`]: [
        json(200, { ...detail(), category: { id: CAT_BIZ, name: 'Business' }, cefrLevel: 'B1' }),
      ],
    });
    const u = userEvent.setup();
    const category = await screen.findByRole('combobox', { name: 'Chủ đề' });
    await screen.findByRole('option', { name: 'Business' });
    expect(
      within(category)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Chưa phân loại', 'Business', 'Travel']);
    await u.selectOptions(category, CAT_BIZ);
    const level = screen.getByRole('combobox', { name: 'Trình độ' });
    expect(level).toHaveValue('');
    expect(within(level).getAllByRole('option')[0]).toHaveTextContent('Chưa có trình độ');
    await u.selectOptions(level, 'B1');
    await u.type(screen.getByLabelText('Thẻ (tối đa 10)'), '  Job   Interview {Enter}');
    expect(within(screen.getByRole('list', { name: 'Thẻ của bài' })).getAllByRole('listitem')).toHaveLength(
      2,
    );
    await u.click(screen.getByRole('button', { name: 'Bỏ thẻ interview' }));
    await u.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã lưu chủ đề, trình độ và thẻ.');
    expect(bodyOf(calls(fetch, 'PUT', `/api/admin/library/${ID}/meta`)[0])).toEqual({
      categoryId: CAT_BIZ,
      cefrLevel: 'B1',
      tags: ['job interview'],
    });
  });

  it('offers existing tags that start with the typed text', async () => {
    const { fetch } = renderLesson();
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Thẻ (tối đa 10)'), 'Jo');
    const offered = await screen.findByRole('group', { name: 'Thẻ đã có' });
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => url === '/api/admin/tags?prefix=jo')).toBe(true),
    );
    await u.click(within(offered).getByRole('button', { name: '+ jobs' }));
    expect(within(screen.getByRole('list', { name: 'Thẻ của bài' })).getByText(/jobs/)).toBeInTheDocument();
  });

  it('refuses an eleventh tag before calling the api, and shows invalid_tags from the api', async () => {
    const tags = Array.from({ length: 10 }, (_, i) => `tag ${i}`);
    const { fetch } = renderLesson(
      { [`PUT /admin/library/${ID}/meta`]: [codedProblem(422, 'invalid_tags')] },
      detail({ tags }),
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Thẻ (tối đa 10)'), 'one more{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Mỗi bài có tối đa 10 thẻ.');
    await u.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText(/Thẻ không hợp lệ/)).toBeInTheDocument();
    expect(calls(fetch, 'PUT', `/api/admin/library/${ID}/meta`)).toHaveLength(1);
  });
});

describe('LibraryLessonPage suggested level (spec 004 US7, T080)', () => {
  it('shows the suggestion with reasons and hard words; "Dùng trình độ này" fills the level', async () => {
    renderLesson();
    const u = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Trình độ gợi ý: B2' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Lý do' })).toHaveTextContent('Nói nhanh');
    expect(screen.getByText(/negotiate, leverage/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Dùng trình độ này' }));
    expect(screen.getByRole('combobox', { name: 'Trình độ' })).toHaveValue('B2');
  });

  it('says when there is no suggestion and asks for an estimate', async () => {
    const { fetch } = renderLesson(
      { [`POST /admin/library/${ID}/estimate-level`]: [json(202, { jobId: 'j-1' })] },
      detail({ levelEstimate: null }),
    );
    const u = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Chưa có trình độ gợi ý' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dùng trình độ này' })).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Ước lượng trình độ' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã yêu cầu ước lượng trình độ.');
    expect(calls(fetch, 'POST', `/api/admin/library/${ID}/estimate-level`)).toHaveLength(1);
  });

  it('offers no estimate for a lesson that is not ready', async () => {
    renderLesson({}, detail({ status: 'processing', levelEstimate: null }));
    await screen.findByRole('heading', { name: 'Chưa có trình độ gợi ý' });
    expect(screen.queryByRole('button', { name: 'Ước lượng trình độ' })).not.toBeInTheDocument();
  });
});

describe('LibraryLessonPage remove dialog (spec 004 US5, T066)', () => {
  it('offers "return to learner" as the default for a moved lesson', async () => {
    const { fetch } = renderLesson(
      { [`POST /admin/library/${ID}/remove`]: [json(200, { mode: 'return' })] },
      detail({ origin: 'moved', movedFrom: 'ne***@example.com' }),
    );
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Gỡ khỏi thư viện' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /Trả lại cho người học/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Xóa hẳn' })).not.toBeChecked();
    await u.click(within(dialog).getByRole('button', { name: 'Trả lại cho người học' }));
    // The page navigates back to the list; under a busy full run this can take more than 1 s.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Thư viện bài học' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Đã trả bài về cho người học.'));
    expect(bodyOf(calls(fetch, 'POST', `/api/admin/library/${ID}/remove`)[0])).toEqual({ mode: 'return' });
  });

  it('offers only "delete" for other lessons, and can be closed without a call', async () => {
    const { fetch } = renderLesson({ [`POST /admin/library/${ID}/remove`]: [json(200, { mode: 'delete' })] });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Gỡ khỏi thư viện' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(calls(fetch, 'POST', `/api/admin/library/${ID}/remove`)).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Gỡ khỏi thư viện' }));
    dialog = screen.getByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Xóa hẳn' }));
    expect(await screen.findByText('Đã gỡ bài khỏi thư viện.')).toBeInTheDocument();
    expect(bodyOf(calls(fetch, 'POST', `/api/admin/library/${ID}/remove`)[0])).toEqual({ mode: 'delete' });
  });

  it('offers only "delete" when the original learner account is gone (movedFrom null)', async () => {
    renderLesson({}, detail({ origin: 'moved', movedFrom: null }));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Gỡ khỏi thư viện' }));
    expect(within(screen.getByRole('dialog')).queryByRole('radio')).not.toBeInTheDocument();
  });

  it('switches to delete on 409 cannot_return', async () => {
    renderLesson(
      { [`POST /admin/library/${ID}/remove`]: [codedProblem(409, 'cannot_return')] },
      detail({ origin: 'moved', movedFrom: 'ne***@example.com' }),
    );
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Gỡ khỏi thư viện' }));
    const dialog = screen.getByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Trả lại cho người học' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Chỉ có thể xóa hẳn.');
    expect(within(dialog).getByRole('radio', { name: 'Xóa hẳn' })).toBeChecked();
  });

  it('has no editor or remove action on a removed lesson', async () => {
    renderLesson({}, detail({ removedAt: '2026-12-13T08:00:00Z' }));
    expect(await screen.findByText('Đã gỡ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gỡ khỏi thư viện' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu' })).not.toBeInTheDocument();
  });
});
