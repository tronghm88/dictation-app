import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { codedProblem, json, mockBackend, renderApp } from '../../test/renderApp';

const signedIn = { 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] };

const limits = (over: Record<string, unknown> = {}) =>
  json(200, {
    dailyLessonQuota: 1,
    usedToday: 0,
    resetsAt: '2026-12-14T00:00:00+07:00',
    libraryAccess: false,
    libraryEnabled: false,
    maxYoutubeMin: 30,
    maxAudioMb: 50,
    maxAudioMin: 30,
    ...over,
  });

const limitsCalls = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls.filter(([u]) => u === '/api/me/limits').length;

describe('add form quota (spec 004 US2, T039)', () => {
  it('shows the quota line and the length limit before adding', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 0, dailyLessonQuota: 3 })],
    });
    renderApp('/videos', fetch);
    const line = await screen.findByTestId('quota-line');
    expect(line).toHaveTextContent('Bài mới hôm nay: 0/3');
    expect(line).toHaveTextContent('Video dài tối đa 30 phút.');
  });

  it('says "Không giới hạn mỗi ngày" for an unlimited quota', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ dailyLessonQuota: null, usedToday: 4 })],
    });
    renderApp('/videos', fetch);
    expect(await screen.findByTestId('quota-line')).toHaveTextContent('Không giới hạn mỗi ngày');
  });

  it('shows quota.reached with the quota on 409 quota_reached, and reloads the quota', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 1 })],
      'POST /videos': [
        codedProblem(409, 'quota_reached', { quota: 1, resetsAt: '2026-12-14T00:00:00+07:00' }),
      ],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    await screen.findByTestId('quota-line');
    const before = limitsCalls(fetch);
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn chỉ thêm được 1 bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam).',
    );
    await waitFor(() => expect(limitsCalls(fetch)).toBeGreaterThan(before));
  });

  it('updates the quota line after a lesson is added', async () => {
    const fetch = mockBackend({
      ...signedIn,
      'GET /videos': [json(200, [])],
      'GET /me/limits': [limits({ usedToday: 0 }), limits({ usedToday: 1 })],
      'POST /videos': [
        json(201, { id: 'eeeeeeee-0000-0000-0000-000000000001', youtubeId: 'dQw4w9WgXcQ', status: 'queued' }),
      ],
    });
    renderApp('/videos', fetch);
    const user = userEvent.setup();
    expect(await screen.findByTestId('quota-line')).toHaveTextContent('Bài mới hôm nay: 0/1');
    await user.type(screen.getByLabelText('Link YouTube'), 'https://youtu.be/dQw4w9WgXcQ');
    await user.click(screen.getByRole('button', { name: 'Thêm video' }));
    await waitFor(() => expect(screen.getByTestId('quota-line')).toHaveTextContent('Bài mới hôm nay: 1/1'));
  });
});
