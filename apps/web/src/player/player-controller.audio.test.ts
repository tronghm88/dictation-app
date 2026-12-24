// SC-005 (spec 002): the sentence controller on top of the audio adapter keeps the padding,
// stop-at-end, range clamp and rate behaviour of `player-controller.test.ts` (T041).
import { describe, expect, it, vi } from 'vitest';
import { fakeAudioElement } from '../test/fakeAudio';
import { createAudioPlayer } from './audio';
import { createPlayerController, speedOptions } from './player-controller';
import type { FrameScheduler } from './player-controller';

/** Manual requestAnimationFrame; each frame moves the fake media clock first. */
class FakeFrames implements FrameScheduler {
  private queue = new Map<number, () => void>();
  private nextId = 1;
  clock = 0;
  constructor(private readonly media: ReturnType<typeof fakeAudioElement>) {}
  request(cb: () => void) {
    const id = this.nextId++;
    this.queue.set(id, cb);
    return id;
  }
  cancel(id: number) {
    this.queue.delete(id);
  }
  now() {
    return this.clock;
  }
  get pending() {
    return this.queue.size;
  }
  frame(seconds = 1 / 60) {
    this.media.advance(seconds);
    this.clock += seconds * 1000;
    const callbacks = [...this.queue.values()];
    this.queue.clear();
    for (const cb of callbacks) cb();
  }
  runFor(seconds: number) {
    const steps = Math.ceil(seconds * 60);
    for (let i = 0; i < steps; i++) this.frame();
  }
}

function setup(padMs = 200, minRangeS = 0.5) {
  const media = fakeAudioElement();
  const frames = new FakeFrames(media);
  const host = document.createElement('div');
  const player = createAudioPlayer(host, 'https://store.test/a.m4a', {
    onError: () => undefined,
    createElement: () => media.el,
  });
  const controller = createPlayerController(player, { padMs, minRangeS }, frames);
  return { media, frames, controller, el: media.el };
}

describe('player controller on the audio adapter (spec 002 SC-005)', () => {
  it('seeks to start − pad, plays, and stops at end + pad', () => {
    const { el, frames, controller } = setup(200);
    controller.playSentence({ start: 10, end: 12 });
    expect(el.currentTime).toBeCloseTo(9.8, 5);
    expect(el.paused).toBe(false);
    expect(controller.playing).toBe(true);

    frames.runFor(2.3); // 9.8 + 2.3 = 12.1 < 12.2
    expect(el.paused).toBe(false);

    frames.runFor(0.2);
    expect(el.paused).toBe(true);
    expect(el.currentTime).toBeGreaterThanOrEqual(12.2);
    expect(el.currentTime).toBeLessThan(12.25);
    expect(controller.playing).toBe(false);
    expect(frames.pending).toBe(0);
  });

  it('never seeks before 0 for a sentence at the start', () => {
    const { el, controller } = setup(200);
    controller.playSentence({ start: 0.1, end: 1 });
    expect(el.currentTime).toBe(0);
  });

  it('keeps the padding inside the silence to the neighbours', () => {
    const { el, frames, controller } = setup(200);
    controller.playSentence({ start: 2.18, end: 4, prevEnd: 2.1, nextStart: 4.08 });
    expect(el.currentTime).toBeCloseTo(2.14, 5);
    frames.runFor(1.85); // 2.14 + 1.85 = 3.99
    expect(el.paused).toBe(false);
    frames.runFor(0.1); // passes 4.04, the middle of 4.00–4.08
    expect(el.paused).toBe(true);
    expect(el.currentTime).toBeLessThan(4.07);
  });

  it('sets the playback rate before playing and plays at that rate', () => {
    const { media, el, frames, controller } = setup(200);
    controller.playSentence({ start: 5, end: 6 }, 0.75);
    expect(el.playbackRate).toBe(0.75);
    expect(media.calls.indexOf('play')).toBeGreaterThanOrEqual(0);
    // 1.4 s of media (4.8 → 6.2) at 0.75x takes about 1.87 s.
    frames.runFor(1.8);
    expect(el.paused).toBe(false);
    frames.runFor(0.15);
    expect(el.paused).toBe(true);
  });

  it('plays only a clamped range, with the same stop loop', () => {
    const { el, frames, controller } = setup(200);
    const played = controller.playRange({ start: 10, end: 16 }, { fromS: 8, toS: 11 });
    expect(played).toEqual({ fromS: 10, toS: 11 });
    expect(el.currentTime).toBeCloseTo(9.8, 5);
    frames.runFor(1.3); // 9.8 + 1.3 = 11.1 < 11.2
    expect(el.paused).toBe(false);
    frames.runFor(0.2);
    expect(el.paused).toBe(true);
  });

  it('applies the minimum range length', () => {
    const { controller } = setup(200, 0.5);
    expect(controller.playRange({ start: 10, end: 16 }, { fromS: 12, toS: 12.1 })).toEqual({
      fromS: 12,
      toS: 12.5,
    });
  });

  it('stop() pauses and ends the loop', () => {
    const { el, frames, controller } = setup();
    controller.playSentence({ start: 10, end: 12 });
    controller.stop();
    expect(el.paused).toBe(true);
    expect(frames.pending).toBe(0);
  });

  it('offers 0.5x, 0.75x and 1x', () => {
    const media = fakeAudioElement();
    const player = createAudioPlayer(document.createElement('div'), 'https://store.test/a.m4a', {
      onError: () => undefined,
      createElement: () => media.el,
    });
    expect(speedOptions(player.getAvailablePlaybackRates())).toEqual([0.5, 0.75, 1]);
  });
});

describe('listening mode on the audio adapter (spec 007 T038)', () => {
  function listen() {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const ctx = setup();
    const onProgress = vi.fn<(s: number) => void>();
    const onEnded = vi.fn();
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds * 10); i++) {
        ctx.media.advance(0.1);
        ctx.frames.clock += 100;
        vi.advanceTimersByTime(100);
      }
    };
    ctx.controller.playFull(0, 1, { onProgress, onEnded });
    return { ...ctx, onProgress, onEnded, run };
  }

  it('ends on the `ended` event, also when the browser sends `pause` just before it', () => {
    const { el, run, onEnded, controller } = listen();
    run(10);
    Object.defineProperty(el, 'ended', { value: true, configurable: true });
    el.pause();
    el.dispatchEvent(new Event('pause'));
    el.dispatchEvent(new Event('ended'));
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(controller.playing).toBe(false);
    vi.useRealTimers();
  });

  it('follows `pause` and `play` of the element (media keys, lock screen)', () => {
    const { el, run, controller } = listen();
    run(2);
    el.pause();
    el.dispatchEvent(new Event('pause'));
    expect(controller.playing).toBe(false);
    void el.play();
    el.dispatchEvent(new Event('play'));
    expect(controller.playing).toBe(true);
    vi.useRealTimers();
  });

  it('undoes a seek made outside the app and restores the rate', () => {
    const { el, run } = listen();
    run(10);
    el.currentTime = 200;
    el.playbackRate = 2;
    run(0.5);
    expect(el.currentTime).toBeLessThan(12);
    expect(el.playbackRate).toBe(1);
    vi.useRealTimers();
  });
});
