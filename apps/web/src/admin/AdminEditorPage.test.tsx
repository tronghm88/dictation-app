import { StrictMode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api';
import { AppProviders } from '../app/AppProviders';
import { createQueryClient } from '../app/queryClient';
import { installMatchMedia } from '../test/matchMedia';
import { json, mockBackend, problem } from '../test/renderApp';
import { AdminAuthProvider } from './AdminAuthContext';
import { createAdminClient } from './adminClient';
import { adminEditorRoutes } from './editorRoutes';

vi.mock('../player/youtube', () => ({
  createYouTubePlayer: vi.fn(() => new Promise(() => {})),
}));

const VID = '11111111-1111-4111-8111-111111111111';
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const sentence = (n: number, start: number) => ({
  id: `22222222-2222-4222-8222-00000000000${n}`,
  idx: n - 1,
  start,
  end: start + 1,
  words: [{ w: `Word${n}`, start: start + 0.1, end: start + 0.9, score: 0.9 }],
  translationPending: false,
  openReports: 0,
});
const LESSON = {
  video: {
    id: VID,
    source: 'youtube',
    youtubeId: 'abcdefghijk',
    durationS: 60,
    title: 'Small talk',
    cefrLevel: null,
    categoryId: null,
    tags: [],
    levelEstimate: null,
    infoUpdatedAt: null,
  },
  timeline: { version: 2, savedAt: null, savedBy: 'admin@example.com', sentences: [sentence(1, 1), sentence(2, 4)] },
  config: { longSentenceS: 15, longSentenceWords: 25, silenceS: 2, gapS: 3, nudgeS: 0.1, minWordS: 0.05 },
};
const version = (v: number, after: number) => ({
  version: v,
  savedAt: '2026-12-19T10:00:00Z',
  savedBy: v === 0 ? null : 'admin@example.com',
  restoredFrom: null,
  summary: { unchanged: 1, changed: 0, added: 0, retired: 0 },
  sentencesBefore: 2,
  sentencesAfter: after,
});
const HISTORY = { versions: [version(2, 2), version(1, 1), version(0, 2)] };

function renderEditor(routes: Parameters<typeof mockBackend>[0] = {}, path = `/admin/library/${VID}/edit`) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    [`GET /admin/library/${VID}/editor`]: [json(200, LESSON)],
    [`GET /admin/library/${VID}/editor/history`]: [json(200, HISTORY)],
    'GET /admin/categories': [json(200, { items: [{ id: 'c1', name: 'Empty', position: 0, lessonCount: 0 }] })],
    'GET /admin/tags': [json(200, { items: [] })],
    ...routes,
  });
  const api = createApiClient({ fetch });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const router = createMemoryRouter(
    [
      {
        path: '/admin',
        element: (
          <AdminAuthProvider client={createAdminClient(fetch)}>
            <Outlet />
          </AdminAuthProvider>
        ),
        children: [
          // The lazy routes `app/routes.tsx` mounts under the admin layout.
          ...adminEditorRoutes,
          { path: 'library/:id', element: <h1>Lesson page</h1> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <StrictMode>
      <AppProviders api={api} queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
  return { fetch, router };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(([u, i]) => (i as RequestInit).method === method && String(u).split('?')[0] === path);

afterEach(() => installMatchMedia.restore());

describe('AdminEditorPage (spec 005 US5, T083, T084)', () => {
  it('opens the editor over the admin routes, without any learner call', async () => {
    const { fetch } = renderEditor();
    expect(await screen.findByRole('heading', { level: 1, name: 'Small talk' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('link', { name: '← Về bài học' })).toHaveAttribute('href', `/admin/library/${VID}`);
    expect(calls(fetch, 'GET', `/api/admin/library/${VID}/editor`).length).toBeGreaterThan(0);
    expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/moderation'))).toBe(false);
  });

  it('offers every admin category in the Info tab (?section=info)', async () => {
    renderEditor({}, `/admin/library/${VID}/edit?section=info`);
    const category = await screen.findByRole('combobox', { name: 'Chủ đề' });
    expect(await within(category).findByRole('option', { name: 'Empty' })).toBeInTheDocument();
  });

  it('shows the history under the Timeline and restores a version as a new one', async () => {
    const user = userEvent.setup();
    const restored = { version: 3, summary: { unchanged: 1, changed: 0, added: 0, retired: 1 }, sentences: [sentence(1, 1)] };
    const { fetch } = renderEditor({
      [`POST /admin/library/${VID}/editor/restore`]: [json(200, restored)],
    });
    await screen.findByRole('heading', { name: 'Lịch sử' });
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    await user.click(await screen.findByRole('button', { name: 'Khôi phục phiên bản 1' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Khôi phục phiên bản 1' }));
    await waitFor(() => expect(calls(fetch, 'POST', `/api/admin/library/${VID}/editor/restore`)).toHaveLength(1));
    expect(JSON.parse(String(calls(fetch, 'POST', `/api/admin/library/${VID}/editor/restore`)[0]![1].body))).toEqual({
      version: 1,
      baseVersion: 2,
    });
    // The Timeline starts again from the restored list.
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(await screen.findByText(/Đã khôi phục phiên bản 1/)).toBeInTheDocument();
  });

  it('blocks a restore while the Timeline has unsaved changes', async () => {
    const user = userEvent.setup();
    renderEditor();
    const panel = await screen.findByRole('region', { name: 'Câu 1' });
    await user.click(within(panel).getByRole('button', { name: 'Xoá câu' }));
    expect(await screen.findByRole('button', { name: 'Khôi phục phiên bản 1' })).toBeDisabled();
  });

  it('shows the desktop-only screen on a small screen', async () => {
    installMatchMedia({ width: 400, finePointer: false });
    renderEditor();
    expect(await screen.findByText('Trình sửa bài học cần màn hình lớn hơn. Hãy dùng máy tính.')).toBeInTheDocument();
  });
});

describe('AdminEditorPage quiz section (spec 007 T075)', () => {
  const QUIZ = {
    state: 'ready',
    outOfDate: true,
    levelDiffers: false,
    level: 'B1',
    promptVersion: 'quiz-v1',
    model: 'local',
    jobOpen: false,
    questions: [
      {
        id: '44444444-4444-4444-8444-000000000001',
        type: 'main',
        text: 'What is it about?',
        options: ['A', 'B', 'C'],
        answerIdx: 0,
        evidence: [{ text: 'It is about A.', start: 3, end: 5 }],
      },
    ],
  };

  it('reads the quiz over the admin route', async () => {
    const { fetch } = renderEditor(
      { [`GET /admin/library/${VID}/editor/quiz`]: [json(200, QUIZ)] },
      `/admin/library/${VID}/edit?section=quiz`,
    );
    const card = await screen.findByRole('article', { name: 'Câu 1' });
    expect(within(card).getByText('What is it about?')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Câu hỏi' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Bài đã được sửa sau khi tạo quiz.')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/moderation'))).toBe(false);
  });
});
