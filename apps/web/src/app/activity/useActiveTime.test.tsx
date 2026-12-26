import { act, fireEvent, render } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api';
import { json, mockBackend, noContent, problem } from '../../test/renderApp';
import { AppProviders } from '../AppProviders';
import { beat, stopBeating } from './recordingHeartbeat';
import { useActiveTime } from './useActiveTime';
import type { ActiveTimeOptions, ActivityKind } from './useActiveTime';

function Page({ kind = 'dictation', ...props }: ActiveTimeOptions & { kind?: ActivityKind }) {
  useActiveTime(kind, props);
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
    stopBeating();
  });

  async function open(
    settings: () => Response = () => problem(404, 'none'),
    props: ActiveTimeOptions & { kind?: ActivityKind } = {},
  ) {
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

  it('counts nothing while a shadowing recording runs in another tab (spec 008 FR-013)', async () => {
    const { posts, unmount } = await open();
    await type(10);
    for (let i = 0; i < 30; i++) {
      beat();
      await pass(1);
      press();
    }
    stopBeating();
    await type(10);
    unmount();
    await pass(0);
    expect(posts()).toEqual([{ activeSeconds: 20, kind: 'dictation' }]);
  });

  it('sends active seconds every minute with the default settings', async () => {
    const { posts } = await open();
    await type(121);
    expect(posts()).toEqual([
      { activeSeconds: 59, kind: 'dictation' },
      { activeSeconds: 60, kind: 'dictation' },
    ]);
  });

  it('uses the settings of the api', async () => {
    const { posts } = await open(() => json(200, { locale: 'vi', activity: { idleGapS: 5, flushS: 10 }, shadowing: { maxMinutes: 30 } }));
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

  describe('listening without touching the page (spec 007 T048, research R9)', () => {
    const quiz = { kind: 'quiz' as const, tickWhilePlaying: true };

    it('counts the whole listen as quiz time, longer than the idle gap', async () => {
      const { posts, update, unmount } = await open(undefined, quiz);
      update({ ...quiz, playing: true });
      await pass(300);
      unmount();
      const sent = posts();
      expect(sent.every((p) => p.kind === 'quiz')).toBe(true);
      expect(sent.reduce((sum, p) => sum + p.activeSeconds, 0)).toBe(300);
    });

    it('counts the last seconds when the audio stops', async () => {
      const { posts, update, unmount } = await open(undefined, quiz);
      update({ ...quiz, playing: true });
      await pass(45);
      update({ ...quiz, playing: false });
      await pass(600);
      unmount();
      expect(posts().reduce((sum, p) => sum + p.activeSeconds, 0)).toBe(45);
    });

    it('counts nothing while the window is not in use', async () => {
      const { posts, update, unmount } = await open(undefined, quiz);
      focused = false;
      update({ ...quiz, playing: true });
      await pass(300);
      unmount();
      expect(posts()).toEqual([]);
    });

    it('is off for other users of the hook: a long play still stops counting', async () => {
      const { posts, update, unmount } = await open();
      update({ playing: true });
      await pass(300);
      unmount();
      expect(posts()).toEqual([]);
    });
  });
});
