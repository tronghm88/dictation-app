import { vi } from 'vitest';

/**
 * A real `<audio>` element whose media methods and state are replaced by plain fields, so tests
 * do not depend on jsdom's (missing) media support. `currentTime`, `playbackRate` and `paused`
 * are own writable properties that shadow the prototype accessors. Time moves only through
 * `advance`, like the fake YouTube player of `player-controller.test.ts`.
 */
export function fakeAudioElement() {
  const el = document.createElement('audio');
  const calls: string[] = [];
  const setPaused = (value: boolean) =>
    Object.defineProperty(el, 'paused', { value, writable: true, configurable: true });
  Object.defineProperties(el, {
    currentTime: { value: 0, writable: true },
    playbackRate: { value: 1, writable: true },
    paused: { value: true, writable: true, configurable: true },
    error: { value: null, writable: true, configurable: true },
    play: {
      value: vi.fn(() => {
        calls.push('play');
        setPaused(false);
        return Promise.resolve();
      }),
    },
    pause: {
      value: vi.fn(() => {
        calls.push('pause');
        setPaused(true);
      }),
    },
    load: { value: vi.fn(() => calls.push('load')) },
  });
  return {
    el,
    calls,
    /** Fires a media error with the given `MediaError.code` (2 = network). */
    failWith(code: number) {
      Object.defineProperty(el, 'error', { value: { code }, writable: true, configurable: true });
      el.dispatchEvent(new Event('error'));
    },
    /** Plays `seconds` of wall-clock time if playing. */
    advance(seconds: number) {
      if (!el.paused) el.currentTime += seconds * el.playbackRate;
    },
  };
}
