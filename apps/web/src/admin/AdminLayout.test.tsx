import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json, mockBackend, problem, renderApp } from '../test/renderApp';

/** Fast change 20261220-192028 (admin-ui): admin shell, sidebar and theme. */
const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const EMPTY = json(200, { items: [], page: 1, pageSize: 50, total: 0, pendingCount: 0 });

function renderAdmin(path: string) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/users': [EMPTY],
    'GET /admin/library': [EMPTY],
    'GET /admin/reports/count': [json(200, { open: 3 })],
    'GET /admin/dashboard/warnings': [json(200, { items: [] })],
  });
  vi.stubGlobal('fetch', fetch);
  return renderApp(path, fetch);
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Admin shell (fast 20261220-192028 admin-ui)', () => {
  it('shows the sidebar navigation with the current page and the page name in the topbar', async () => {
    renderAdmin('/admin/users');
    const sidebar = await screen.findByRole('complementary', { name: 'Thanh bên quản trị' });
    const nav = within(sidebar).getByRole('navigation', { name: 'Quản trị' });
    for (const name of ['Người dùng', 'Thư viện', 'Đề xuất', 'Chủ đề']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('link', { name: 'Người dùng' })).toHaveAttribute('aria-current', 'page');
    const topbar = screen.getByRole('banner');
    expect(within(topbar).getByText('Người dùng', { selector: '[aria-current="page"]' })).toBeInTheDocument();
    expect(within(topbar).getByText('admin@example.com')).toBeInTheDocument();
  });

  it('puts "Tổng quan" first and "Nhập từ YouTube" right after "Thư viện" (spec 006 T072)', async () => {
    renderAdmin('/admin/users');
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    const names = within(nav)
      .getAllByRole('link')
      .map((l) => l.textContent);
    expect(names[0]).toBe('Tổng quan');
    // fast 20261225-073446: the job queue page comes right after the Dashboard
    expect(names[1]).toBe('Hàng đợi xử lý');
    expect(within(nav).getByRole('link', { name: 'Hàng đợi xử lý' })).toHaveAttribute('href', '/admin/jobs');
    expect(names.indexOf('Nhập từ YouTube')).toBe(names.indexOf('Thư viện') + 1);
    expect(within(nav).getByRole('link', { name: 'Tổng quan' })).toHaveAttribute('href', '/admin/dashboard');
    expect(within(nav).getByRole('link', { name: 'Nhập từ YouTube' })).toHaveAttribute(
      'href',
      '/admin/imports',
    );
  });

  it('sends /admin to the Dashboard (spec 006 T072)', async () => {
    const { router } = renderAdmin('/admin');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/dashboard');
  });

  it('collapses the sidebar to icons and keeps the link names', async () => {
    renderAdmin('/admin/users');
    const toggle = await screen.findByRole('button', { name: 'Thu gọn thanh bên' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const nav = screen.getByRole('navigation', { name: 'Quản trị' });
    expect(within(nav).getByRole('link', { name: 'Thư viện' })).toBeInTheDocument();
  });

  it('starts with the sidebar collapsed in the lesson editor, which needs the full width', async () => {
    renderAdmin('/admin/library/11111111-1111-4111-8111-111111111111/edit');
    const toggle = await screen.findByRole('button', { name: 'Thu gọn thanh bên' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('is light by default, switches to dark and remembers it', async () => {
    const first = renderAdmin('/admin/users');
    const root = (await screen.findByRole('complementary', { name: 'Thanh bên quản trị' })).closest(
      '[data-admin-theme]',
    )!;
    expect(root).toHaveAttribute('data-admin-theme', 'light');
    await userEvent.click(screen.getByRole('button', { name: 'Đổi giao diện sáng / tối' }));
    expect(root).toHaveAttribute('data-admin-theme', 'dark');
    // The learner document is not themed.
    expect(document.documentElement).not.toHaveAttribute('data-admin-theme');
    first.unmount();
    vi.unstubAllGlobals();

    renderAdmin('/admin/users');
    const again = (await screen.findByRole('complementary', { name: 'Thanh bên quản trị' })).closest(
      '[data-admin-theme]',
    )!;
    expect(again).toHaveAttribute('data-admin-theme', 'dark');
  });
});
