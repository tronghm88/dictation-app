import { StrictMode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../api';
import { AppProviders } from '../app/AppProviders';
import { createQueryClient } from '../app/queryClient';
import { json, mockBackend, problem } from '../test/renderApp';
import { AdminAuthProvider } from './AdminAuthContext';
import { createAdminClient } from './adminClient';
import { adminEditorRoutes } from './editorRoutes';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const VID = '11111111-1111-4111-8111-111111111111';
const SEG = '22222222-2222-4222-8222-000000000001';

const report = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'wrong_answer',
  note: null,
  createdAt: '2026-12-18T10:00:00Z',
  status: 'open',
  reporterLabel: 'Minh',
  statusNote: null,
  statusChangedAt: null,
  reporterName: 'Minh',
  reporterEmail: 'minh.tran@example.com',
  ...over,
});

const GROUP = {
  segmentId: SEG,
  videoId: VID,
  videoTitle: 'Small talk',
  idx: 2,
  retired: false,
  snapshotText: 'I am twenty years old',
  snapshotStart: 6,
  count: 2,
  latestAt: '2026-12-18T10:00:00Z',
  reports: [
    report('33333333-3333-4333-8333-000000000001'),
    // Without a name: the admin still sees the full email (moderators see a masked label).
    report('33333333-3333-4333-8333-000000000002', {
      reporterLabel: 'a***@example.com',
      reporterName: null,
      reporterEmail: 'anna@example.com',
    }),
  ],
};

const QUIZ_GROUP = {
  questionId: '44444444-4444-4444-8444-000000000001',
  videoId: VID,
  videoTitle: 'Small talk',
  text: 'How old is she?',
  options: ['Ten', 'Twenty', 'Thirty'],
  answerIdx: 1,
  evidence: [{ text: 'I am twenty years old.', start: 6, end: 8 }],
  changed: false,
  count: 1,
  latestAt: '2026-12-18T10:00:00Z',
  reports: [
    {
      id: '55555555-5555-4555-8555-000000000001',
      reason: 'unclear',
      note: null,
      createdAt: '2026-12-18T10:00:00Z',
      status: 'open',
      reporterLabel: 'a***@example.com',
      reporterName: null,
      reporterEmail: 'anna@example.com',
    },
  ],
};

function renderReports() {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/reports': [json(200, { items: [GROUP], page: 1, total: 1 })],
    'GET /admin/reports/count': [json(200, { open: 2, byVideo: { [VID]: 2 } })],
    'GET /admin/quiz-reports': [json(200, { items: [QUIZ_GROUP], page: 1, total: 1 })],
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
        children: adminEditorRoutes,
      },
    ],
    { initialEntries: ['/admin/reports'] },
  );
  render(
    <StrictMode>
      <AppProviders api={api} queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
  return { fetch };
}

describe('AdminReportsPage (spec 005 US5, FR-034)', () => {
  it('shows the shared reports view with the reporter name and full email, over the admin routes', async () => {
    const { fetch } = renderReports();
    expect(await screen.findByRole('heading', { level: 1, name: 'Báo lỗi bài học' })).toBeInTheDocument();
    const group = await screen.findByRole('article', { name: /Small talk.*Câu 3/ });
    expect(within(group).getByText('Người báo: Minh (minh.tran@example.com)')).toBeInTheDocument();
    expect(within(group).getByText('Người báo: anna@example.com')).toBeInTheDocument();
    // Not the moderators' masked label.
    expect(within(group).queryByText(/an\*\*\*@example\.com/)).not.toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'Mở trong trình sửa' })).toHaveAttribute(
      'href',
      `/admin/library/${VID}/edit?section=timeline&segment=${SEG}`,
    );
    expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/admin/reports'))).toBe(true);
    expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/moderation'))).toBe(false);
  });

  it('shows quiz question reports over the admin routes, with the full email (spec 007 T076)', async () => {
    const { fetch } = renderReports();
    const section = await screen.findByRole('region', { name: 'Câu hỏi quiz' });
    const group = await within(section).findByRole('article', { name: /Small talk/ });
    expect(within(group).getByText('Người báo: anna@example.com')).toBeInTheDocument();
    expect(within(group).getByText('Câu hỏi khó hiểu')).toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'Mở trong trình sửa' })).toHaveAttribute(
      'href',
      `/admin/library/${VID}/edit?section=quiz`,
    );
    expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/admin/quiz-reports'))).toBe(true);
  });
});
