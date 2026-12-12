import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';
import { normalizeUserCode } from './WorkersPage';

const activeDevice = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'home-pc',
  lastSeenAt: '2026-12-01T08:30:00Z',
  revokedAt: null,
};
const revokedDevice = {
  id: '22222222-2222-2222-2222-222222222222',
  name: 'old-laptop',
  lastSeenAt: null,
  revokedAt: '2026-11-20T10:00:00Z',
};
const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };

describe('normalizeUserCode', () => {
  it('upper-cases and removes separators', () => {
    expect(normalizeUserCode('abcd-12 34x')).toBe('ABCD1234');
  });
});

describe('WorkersPage', () => {
  it('lists workers with last seen time and revoked state', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /devices': [json(200, [activeDevice, revokedDevice])] });
    renderApp('/settings', fetch);

    await screen.findByText('home-pc');
    const items = screen.getAllByRole('listitem');
    const homePc = items.find((li) => li.textContent?.includes('home-pc'));
    const oldLaptop = items.find((li) => li.textContent?.includes('old-laptop'));
    expect(homePc).toBeDefined();
    expect(oldLaptop).toBeDefined();
    expect(homePc).toHaveTextContent('Đang hoạt động');
    expect(homePc).not.toHaveTextContent('chưa kết nối');
    expect(oldLaptop).toHaveTextContent('Đã thu hồi');
    expect(oldLaptop).toHaveTextContent('chưa kết nối');
    // A revoked worker cannot be revoked again.
    expect(within(oldLaptop!).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Thu hồi home-pc' })).toBeInTheDocument();
  });

  it('shows an empty message when there are no workers', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /devices': [json(200, [])] });
    renderApp('/settings/workers', fetch);

    expect(await screen.findByText('Chưa có worker nào.')).toBeInTheDocument();
  });

  it('confirms a user code and reloads the list', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /devices': [json(200, []), json(200, [activeDevice])],
      'POST /auth/device/confirm': [noContent()],
    });
    renderApp('/settings/workers', fetch);
    const user = userEvent.setup();

    await screen.findByText('Chưa có worker nào.');
    await user.type(screen.getByLabelText('Mã người dùng'), 'abcd1234');
    expect(screen.getByLabelText('Mã người dùng')).toHaveValue('ABCD1234');
    await user.click(screen.getByRole('button', { name: 'Xác nhận' }));

    expect(await screen.findByText('Đã xác nhận worker.')).toBeInTheDocument();
    const confirmCall = fetch.mock.calls.find(([u]) => u === '/api/auth/device/confirm');
    expect(JSON.parse(String(confirmCall?.[1].body))).toEqual({ userCode: 'ABCD1234' });
    expect(new Headers(confirmCall?.[1].headers).get('Authorization')).toBe('Bearer tok');
    expect(await screen.findByText('home-pc')).toBeInTheDocument();
    expect(screen.getByLabelText('Mã người dùng')).toHaveValue('');
  });

  it('validates the code length before calling the api', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /devices': [json(200, [])] });
    renderApp('/settings/workers', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Mã người dùng'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Xác nhận' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('đúng 8 ký tự');
    expect(fetch.mock.calls.some(([u]) => u === '/api/auth/device/confirm')).toBe(false);
  });

  it.each([
    [problem(404, 'Not Found'), 'Không tìm thấy mã này'],
    [new Response(null, { status: 410 }), 'Mã đã hết hạn'],
  ])('shows a clear error for a bad code (%#)', async (response, message) => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /devices': [json(200, [])],
      'POST /auth/device/confirm': [response],
    });
    renderApp('/settings/workers', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Mã người dùng'), 'ZZZZ9999');
    await user.click(screen.getByRole('button', { name: 'Xác nhận' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('revokes a worker after confirmation', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /devices': [
        json(200, [activeDevice]),
        json(200, [{ ...activeDevice, revokedAt: '2026-12-05T09:00:00Z' }]),
      ],
      [`POST /devices/${activeDevice.id}/revoke`]: [noContent()],
    });
    renderApp('/settings/workers', fetch);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Thu hồi home-pc' }));
    const group = screen.getByRole('group', { name: 'Xác nhận thu hồi home-pc' });

    // Cancel first: nothing is sent.
    await user.click(within(group).getByRole('button', { name: 'Huỷ' }));
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/revoke'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Thu hồi home-pc' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Xác nhận thu hồi home-pc' })).getByRole('button', {
        name: 'Thu hồi',
      }),
    );

    expect(await screen.findByText(/Đã thu hồi/)).toBeInTheDocument();
    expect(
      fetch.mock.calls.some(
        ([u, init]) => u === `/api/devices/${activeDevice.id}/revoke` && init.method === 'POST',
      ),
    ).toBe(true);
    expect(screen.queryByRole('button', { name: 'Thu hồi home-pc' })).toBeNull();
  });

  describe('shared worker note (spec 003 FR-044)', () => {
    const NOTE = 'Bài học của bạn được chuẩn bị bởi máy xử lý chung. Bạn không cần đăng ký máy riêng.';
    const meta = (on: boolean) => ({
      'GET /meta': [json(200, { signupEnabled: false, sharedWorkerEnabled: on })],
    });

    it('is shown when the shared worker is on and the learner has no active worker', async () => {
      const fetch = mockBackend({ ...signedIn, ...meta(true), 'GET /devices': [json(200, [revokedDevice])] });
      renderApp('/settings', fetch);
      expect(await screen.findByText(NOTE)).toBeInTheDocument();
    });

    it('is hidden when the learner has an active worker, or the switch is off', async () => {
      const withDevice = mockBackend({
        ...signedIn,
        ...meta(true),
        'GET /devices': [json(200, [activeDevice])],
      });
      const { unmount } = renderApp('/settings', withDevice);
      expect(await screen.findByText('home-pc')).toBeInTheDocument();
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
      unmount();

      const off = mockBackend({ ...signedIn, ...meta(false), 'GET /devices': [json(200, [])] });
      renderApp('/settings', off);
      expect(await screen.findByText('Chưa có worker nào.')).toBeInTheDocument();
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    });
  });
});
