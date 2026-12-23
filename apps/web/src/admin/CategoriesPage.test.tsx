import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codedProblem, json, mockBackend, noContent, problem, renderApp } from '../test/renderApp';

const SESSION = { email: 'admin@example.com', idleTimeoutMin: 30, maxSessionH: 8 };
const BIZ = 'bbbbbbbb-0000-4000-8000-000000000001';
const TRAVEL = 'bbbbbbbb-0000-4000-8000-000000000002';
const LIST = {
  items: [
    { id: TRAVEL, name: 'Travel', position: 1, lessonCount: 0 },
    { id: BIZ, name: 'Business', position: 0, lessonCount: 3 },
  ],
};

function renderCategories(routes: Parameters<typeof mockBackend>[0] = {}) {
  const fetch = mockBackend({
    'POST /auth/refresh': [problem(401, 'Unauthorized')],
    'GET /admin/session': [json(200, SESSION)],
    'GET /admin/categories': [json(200, LIST)],
    ...routes,
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, ...renderApp('/admin/categories', fetch) };
}

const calls = (fetch: ReturnType<typeof mockBackend>, method: string, path: string) =>
  fetch.mock.calls.filter(([u, i]) => (i as RequestInit).method === method && u === path);
const bodyOf = (call: unknown[] | undefined) => JSON.parse(String((call?.[1] as RequestInit).body));
const row = async (name: string) => (await screen.findByRole('cell', { name })).closest('tr')!;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CategoriesPage (spec 004 US6, T059)', () => {
  it('is in the admin nav and lists categories by position with their lesson count', async () => {
    renderCategories();
    const nav = await screen.findByRole('navigation', { name: 'Quản trị' });
    expect(within(nav).getByRole('link', { name: 'Chủ đề' })).toHaveAttribute('href', '/admin/categories');
    expect(within(nav).getByRole('link', { name: 'Đề xuất' })).toHaveAttribute('href', '/admin/suggestions');
    const biz = await row('Business');
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]).toBe(biz);
    expect(within(biz).getByRole('cell', { name: '3' })).toBeInTheDocument();
  });

  it('uses icons, not arrow characters, on the move buttons (admin design system)', async () => {
    renderCategories();
    const biz = await row('Business');
    for (const name of ['Lên trên Business', 'Xuống dưới Business']) {
      const button = within(biz).getByRole('button', { name });
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(button).not.toHaveTextContent(/[↑↓]/);
    }
  });

  it('adds a category and reloads the list', async () => {
    const { fetch } = renderCategories({
      'POST /admin/categories': [json(201, { id: 'new', name: 'Daily life', position: 2, lessonCount: 0 })],
    });
    const u = userEvent.setup();
    await row('Business');
    await u.type(screen.getByLabelText('Tên chủ đề mới'), '  Daily life ');
    await u.click(screen.getByRole('button', { name: 'Thêm chủ đề' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã thêm chủ đề.');
    expect(bodyOf(calls(fetch, 'POST', '/api/admin/categories')[0])).toEqual({ name: 'Daily life' });
    await waitFor(() => expect(calls(fetch, 'GET', '/api/admin/categories').length).toBeGreaterThan(1));
  });

  it('shows category_exists on a duplicate name', async () => {
    renderCategories({ 'POST /admin/categories': [codedProblem(409, 'category_exists')] });
    const u = userEvent.setup();
    await row('Business');
    await u.type(screen.getByLabelText('Tên chủ đề mới'), 'business');
    await u.click(screen.getByRole('button', { name: 'Thêm chủ đề' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã có chủ đề với tên này.');
  });

  it('renames a category', async () => {
    const { fetch } = renderCategories({
      [`PATCH /admin/categories/${BIZ}`]: [
        json(200, { id: BIZ, name: 'Business English', position: 0, lessonCount: 3 }),
      ],
    });
    const u = userEvent.setup();
    await u.click(within(await row('Business')).getByRole('button', { name: 'Đổi tên Business' }));
    const input = screen.getByRole('textbox', { name: 'Tên mới của Business' });
    await u.clear(input);
    await u.type(input, 'Business English');
    await u.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã đổi tên chủ đề.');
    expect(bodyOf(calls(fetch, 'PATCH', `/api/admin/categories/${BIZ}`)[0])).toEqual({
      name: 'Business English',
    });
  });

  it('moves a category up by sending the whole new order', async () => {
    const { fetch } = renderCategories({ 'PUT /admin/categories/order': [json(200, LIST)] });
    const u = userEvent.setup();
    const biz = await row('Business');
    expect(within(biz).getByRole('button', { name: 'Lên trên Business' })).toBeDisabled();
    await u.click(within(await row('Travel')).getByRole('button', { name: 'Lên trên Travel' }));
    await waitFor(() => expect(calls(fetch, 'PUT', '/api/admin/categories/order')).toHaveLength(1));
    expect(bodyOf(calls(fetch, 'PUT', '/api/admin/categories/order')[0])).toEqual({ ids: [TRAVEL, BIZ] });
  });

  it('deletes an unused category and refuses a used one with admin.categoryInUse', async () => {
    const { fetch } = renderCategories({
      [`DELETE /admin/categories/${TRAVEL}`]: [noContent()],
      [`DELETE /admin/categories/${BIZ}`]: [codedProblem(409, 'category_in_use', { lessonCount: 3 })],
    });
    const u = userEvent.setup();
    await u.click(within(await row('Business')).getByRole('button', { name: 'Xóa Business' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '3 bài đang dùng mục này. Hãy chuyển chúng trước.',
    );
    await u.click(within(await row('Travel')).getByRole('button', { name: 'Xóa Travel' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã xóa chủ đề.');
    expect(calls(fetch, 'DELETE', `/api/admin/categories/${TRAVEL}`)).toHaveLength(1);
  });

  it('refuses to delete a category used by an unfinished import, with a link to it (spec 006 FR-020)', async () => {
    const IMPORT = 'cccccccc-0000-4000-8000-000000000001';
    renderCategories({
      [`DELETE /admin/categories/${TRAVEL}`]: [
        codedProblem(409, 'category_in_use_by_import', { importId: IMPORT }),
      ],
    });
    const u = userEvent.setup();
    await u.click(within(await row('Travel')).getByRole('button', { name: 'Xóa Travel' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Một import đang dùng chủ đề này.');
    expect(within(alert).getByRole('link', { name: 'Mở import' })).toHaveAttribute(
      'href',
      `/admin/imports/${IMPORT}`,
    );
  });
});
