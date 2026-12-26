import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MySettings } from '../../api/types';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

const settings = (locale: MySettings['locale']): MySettings => ({ locale, name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 }, dailyGoalMinutes: 30 });
const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };

describe('LanguagePage (T125, FR-066c)', () => {
  it('is a tab of the settings and shows the current language', async () => {
    renderApp('/settings/workers', mockBackend({ ...signedIn, 'GET /me/settings': [json(200, settings('en'))] }));
    await userEvent.setup().click(await screen.findByRole('link', { name: 'Ngôn ngữ báo cáo' }));
    expect(await screen.findByRole('radio', { name: 'English' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Tiếng Việt' })).not.toBeChecked();
    expect(screen.getByRole('group', { name: 'Ngôn ngữ báo cáo' })).toBeInTheDocument();
  });

  it('saves a new language and loads the reports again in it', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/settings': [json(200, settings('vi'))],
      'PATCH /me/settings': [json(200, settings('en'))],
      'GET /reports': [json(200, [])],
    });
    const { router, queryClient } = renderApp('/reports', fetch);
    await screen.findByText(/Chưa có báo cáo nào/);
    await act(() => router.navigate('/settings/language'));
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'English' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Đã lưu.');
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked();
    const patch = fetch.mock.calls.find(([, init]) => init.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1].body))).toEqual({ locale: 'en' });
    // nothing in the old language is left to show
    expect(queryClient.getQueriesData({ queryKey: ['reports'] }).every(([, data]) => data === undefined)).toBe(true);
  });

  it('keeps the old language when saving fails', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /me/settings': [json(200, settings('vi'))],
      'PATCH /me/settings': [problem(500, 'Boom')],
    });
    renderApp('/settings/language', fetch);
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'English' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không lưu được ngôn ngữ. Hãy thử lại.');
    expect(screen.getByRole('radio', { name: 'Tiếng Việt' })).toBeChecked();
  });

  it('shows an error with a retry when the setting cannot be loaded', async () => {
    const fetch = mockBackend({ ...signedIn, 'GET /me/settings': [problem(500, 'Boom'), json(200, settings('vi'))] });
    renderApp('/settings/language', fetch);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được cài đặt.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('radio', { name: 'Tiếng Việt' })).toBeChecked();
  });
});
