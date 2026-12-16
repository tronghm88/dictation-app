import { act, fireEvent, render } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api';
import { json, mockBackend, noContent, problem } from '../../test/renderApp';
import { AppProviders } from '../AppProviders';
import { useActiveTime } from './useActiveTime';
import type { ActiveTimeOptions } from './useActiveTime';

function Page(props: ActiveTimeOptions) {
  useActiveTime('dictation', props);
  return <div data-testid="scroller" />;
}

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useActiveTime (T132)', () => {
  let focused = true;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
    focused = true;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

  async function open(settings: () => Response = () => problem(404, 'none'), props: ActiveTimeOptions = {}) {
    const fetch = mockBackend({
      'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
      'GET /me/settings': settings,
      'POST /activity': [noContent()],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const api = createApiClient({ fetch });
    const ui = (p: ActiveTimeOptions) => (
      <AppProviders api={api} queryClient={client}>
        <Page {...p} />
      </AppProviders>
    );
    const view = render(ui(props));
    await pass(0);
    const posts = () =>
      fetch.mock.calls
        .filter(([u]) => u === '/api/activity')
        .map(([, init]) => JSON.parse(String(init.body)) as { activeSeconds: number; kind: string });
    return { ...view, fetch, posts, update: (p: ActiveTimeOptions) => view.rerender(ui(p)) };
  }
  const pass = (s: number) => act(() => vi.advanceTimersByTimeAsync(s * 1000));
  const press = () => fireEvent.keyDown(document.body, { key: 'a' });
  const type = async (seconds: number) => {
    press();
    for (let i = 0; i < seconds; i++) {
      await pass(1);
      press();
    }
  };

  it('sends active seconds every minute with the default settings', async () => {
    const { posts } = await open();
    await type(121);
    expect(posts()).toEqual([
      { activeSeconds: 59, kind: 'dictation' },
      { activeSeconds: 60, kind: 'dictation' },
    ]);
  });

  it('uses the settings of the api', async () => {
    const { posts } = await open(() => json(200, { locale: 'vi', activity: { idleGapS: 5, flushS: 10 } }));
    press();
    await pass(6); // longer than 5 s: not counted
    await type(6);
    expect(posts()).toEqual([{ activeSeconds: 3, kind: 'dictation' }]);
  });

  it.each(['pointerDown', 'pointerMove', 'keyDown', 'touchStart', 'scroll'] as const)(
    '%s is an interaction',
    async (event) => {
      const { posts, getByTestId, unmount } = await open();
      fireEvent[event](getByTestId('scroller'));
      await pass(7);
      unmount();
      expect(posts()).toEqual([{ activeSeconds: 7, kind: 'dictation' }]);
    },
  );

  it('starting playback is an interaction', async () => {
    const { posts, update, unmount } = await open();
    update({ playing: true });
    await pass(8);
    unmount();
    expect(posts()).toEqual([{ activeSeconds: 8, kind: 'dictation' }]);
  });

  it('sends with keepalive when the tab is hidden, and counts nothing while it is', async () => {
    const { posts, fetch } = await open();
    press();
    await pass(9);
    act(() => setHidden(true));
    expect(posts()).toEqual([{ activeSeconds: 9, kind: 'dictation' }]);
    expect(fetch.mock.calls.find(([u]) => u === '/api/activity')?.[1].keepalive).toBe(true);
    await type(30);
    act(() => setHidden(false));
    await pass(60);
    expect(posts()).toHaveLength(1);
  });

  it('counts only in the focused window, so two windows do not count twice', async () => {
    const { posts } = await open();
    press();
    await pass(10);
    focused = false;
    fireEvent.blur(window);
    await pass(10);
    fireEvent.pointerMove(document.body);
    await pass(10);
    focused = true;
    press();
    await pass(30);
    expect(posts()).toEqual([{ activeSeconds: 10, kind: 'dictation' }]);
  });

  it('keeps counting when the focus goes into the video frame', async () => {
    const { posts, unmount } = await open();
    press();
    await pass(10);
    fireEvent.blur(window); // document.hasFocus() stays true for a frame of the page
    await pass(10);
    unmount();
    expect(posts()).toEqual([{ activeSeconds: 20, kind: 'dictation' }]);
  });

  it('does not count while it is off', async () => {
    const { posts, unmount } = await open(undefined, { enabled: false });
    await type(5);
    unmount();
    expect(posts()).toEqual([]);
  });
});
