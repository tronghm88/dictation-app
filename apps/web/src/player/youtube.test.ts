// The end, play and pause events of the YouTube player (spec 007 T047), on a stub of `window.YT`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createYouTubePlayer } from './youtube';
import type { YouTubeNamespace, YouTubePlayer } from './youtube';

type Options = ConstructorParameters<YouTubeNamespace['Player']>[1];

afterEach(() => {
  delete window.YT;
});

describe('createYouTubePlayer playback events', () => {
  it('reports ended, playing and paused; not buffering or cued; no more after unsubscribe', async () => {
    let options: Options | undefined;
    const Player = function (_host: HTMLElement, given: Options) {
      options = given;
      queueMicrotask(() => given.events?.onReady?.({ target: {} as YouTubePlayer }));
    } as unknown as YouTubeNamespace['Player'];
    window.YT = { Player };

    const player = await createYouTubePlayer(document.createElement('div'), 'abcdefghijk', { onError: vi.fn() });
    const listener = vi.fn();
    const unsubscribe = player.onPlaybackEvent!(listener);
    const change = (data: number) => options!.events!.onStateChange!({ target: player, data });
    for (const state of [-1, 3, 5, 1, 2, 0]) change(state);
    expect(listener.mock.calls.map(([e]) => e as string)).toEqual(['playing', 'paused', 'ended']);
    unsubscribe();
    change(0);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
