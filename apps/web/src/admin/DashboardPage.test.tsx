import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, mockBackend, problem, renderApp } from '../test/renderApp';

/** Spec 006 US3 (T069): Dashboard page with the warning banners (research R9, FR-036, FR-037). */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const IMPORT_ID = 'cccccccc-0000-4000-8000-000000000001';

function renderDashboard(items: unknown[]) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/reports/count': [json(200, { open: 0 })],
    'GET /admin/dashboard/warnings': [json(200, { items })],
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp('/admin/dashboard', fetch) };
}

/** A local time, so the expected "dd/MM HH:mm" text does not depend on the machine time zone. */
const local = (y: number, mo: number, d: number, h: number, mi: number) =>
  new Date(y, mo - 1, d, h, mi).toISOString();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DashboardPage (spec 006 US3, T069)', () => {
  it('has the title "Tổng quan" and the empty state', async () => {
    renderDashboard([]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })).toBeInTheDocument();
    expect(await screen.findByText('Không có cảnh báo.')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /Worker/ })).not.toBeInTheDocument();
  });

  it('shows worker_offline as an error banner with the last contact time', async () => {
    renderDashboard([{ kind: 'worker_offline', lastSeenAt: local(2026, 12, 23, 8, 5) }]);
    const banner = await screen.findByText('Worker chưa liên lạc từ 23/12 08:05. Kiểm tra máy worker.');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveClass('alert-error');
    expect(screen.queryByText('Không có cảnh báo.')).not.toBeInTheDocument();
  });

  it('shows worker_offline without lastSeenAt as "never seen"', async () => {
    renderDashboard([{ kind: 'worker_offline', lastSeenAt: null }]);
    const banner = await screen.findByText('Chưa có worker thư viện nào liên lạc.');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveClass('alert-error');
  });

  it('shows youtube_cooldown as a warning banner', async () => {
    renderDashboard([{ kind: 'youtube_cooldown', until: local(2026, 12, 24, 14, 30) }]);
    const banner = await screen.findByText(
      'YouTube đang tạm dừng trên máy worker đến 24/12 14:30 vì bị giới hạn truy cập. Các bài khác vẫn được xử lý.',
    );
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveClass('alert-warning');
  });

  it('shows ai_app_limit as a warning banner (spec 013 FR-036)', async () => {
    renderDashboard([{ kind: 'ai_app_limit', limit: 300, until: local(2026, 12, 28, 0, 0) }]);
    const banner = await screen.findByText(
      'Hôm nay đã dùng hết giới hạn gọi AI của cả app (300 lời gọi). AI tạm dừng đến 28/12 00:00.',
    );
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveClass('alert-warning');
  });

  it('shows import_failures as an error banner that links to the import', async () => {
    renderDashboard([
      { kind: 'worker_offline', lastSeenAt: null },
      { kind: 'import_failures', importId: IMPORT_ID, title: 'TED Talks', failed: 3 },
    ]);
    const banner = (await screen.findByText(/Import "TED Talks" có 3 video lỗi\./)).closest(
      '[role="status"]',
    )!;
    expect(banner).toHaveClass('alert-error');
    expect(within(banner as HTMLElement).getByRole('link', { name: 'Xem import' })).toHaveAttribute(
      'href',
      `/admin/imports/${IMPORT_ID}`,
    );
    expect(screen.getAllByRole('status').filter((s) => s.className.includes('alert-'))).toHaveLength(2);
  });

  it('is the first item of the admin navigation', async () => {
    renderDashboard([]);
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    const first = within(nav).getAllByRole('link')[0];
    expect(first).toHaveAccessibleName('Tổng quan');
    expect(first).toHaveAttribute('aria-current', 'page');
  });
});
