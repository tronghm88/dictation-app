import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';

/** Fast change 20261219-113633: the learner's name in Settings → Hồ sơ. */
const me = (name: string | null) => ({ locale: 'vi', name, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 } });
const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };
const RULE = 'Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự.';

async function openProfile(fetch: ReturnType<typeof mockBackend>) {
  renderApp('/settings/workers', fetch);
  const user = userEvent.setup();
  await screen.findByRole('link', { name: 'Ngôn ngữ báo cáo' });
  const tab = screen.queryByRole('link', { name: 'Hồ sơ' });
  expect(tab).toBeInTheDocument();
  await user.click(tab!);
  return user;
}

describe('ProfilePage (fast 20261219-113633)', () => {
  it('is a tab of the settings and shows the current name', async () => {
    await openProfile(mockBackend({ ...signedIn, 'GET /me/settings': [json(200, me('Windy'))] }));
    expect(await screen.findByLabelText('Tên')).toHaveValue('Windy');
  });

  it('shows an empty field when the account has no name', async () => {
    await openProfile(mockBackend({ ...signedIn, 'GET /me/settings': [json(200, me(null))] }));
    expect(await screen.findByLabelText('Tên')).toHaveValue('');
  });

  it('saves a new name trimmed, says so, and the header greets with it', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/settings': [json(200, me('Windy'))],
      'PATCH /me/settings': [json(200, me('Windy H'))],
    });
    const user = await openProfile(fetch);
    const field = await screen.findByLabelText('Tên');
    await user.clear(field);
    await user.type(field, ' Windy H ');
    await user.click(screen.getByRole('button', { name: 'Lưu' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Đã lưu.');
    const patch = fetch.mock.calls.find(([, init]) => init.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1].body))).toEqual({ name: 'Windy H' });
    expect(await screen.findByText('Xin chào, Windy H')).toBeInTheDocument();
  });

  it.each(['', 'Windy_H', 'Hoàng'])('refuses %j without calling the api', async (name) => {
    const fetch = mockBackend({ ...signedIn, 'GET /me/settings': [json(200, me('Windy'))] });
    const user = await openProfile(fetch);
    const field = await screen.findByLabelText('Tên');
    await user.clear(field);
    if (name) await user.type(field, name);
    await user.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText(RULE)).toBeInTheDocument();
    expect(fetch.mock.calls.some(([, init]) => init.method === 'PATCH')).toBe(false);
  });

  it('shows the rule when the api refuses the name', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/settings': [json(200, me('Windy'))],
      'PATCH /me/settings': [
        codedProblem(400, 'validation_error', {
          errors: [{ path: '/name', message: 'x', keyword: 'pattern' }],
        }),
      ],
    });
    const user = await openProfile(fetch);
    await user.type(await screen.findByLabelText('Tên'), '2');
    await user.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText(RULE)).toBeInTheDocument();
  });
});
