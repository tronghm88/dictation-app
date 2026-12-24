import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampRange,
  createPlayerController,
  DEFAULT_PLAYER_CONFIG,
  playerConfigFrom,
  speedOptions,
} from './player-controller';
import type { FrameScheduler, PlaybackEvent, PlayerLike } from './player-controller';

/** Fake YouTube IFrame player: time moves only when the test advances it. */
class FakePlayer implements PlayerLike {
  time = 0;
  rate = 1;
  playing = false;
  rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  calls: string[] = [];
  /** When set, getCurrentTime keeps returning this value (a seek that has not landed yet). */
  staleTime: number | null = null;
  /**
   * When set, getCurrentTime only moves in steps of this many seconds, like the YouTube iframe,
   * which reports its time a few times per second.
   */
  reportStepS: number | null = null;

  seekTo(seconds: number) {
    this.calls.push(`seek ${seconds.toFixed(2)}`);
    this.time = seconds;
  }
  playVideo() {
    this.calls.push('play');
    this.playing = true;
  }
  pauseVideo() {
    this.calls.push('pause');
    this.playing = false;
  }
  getCurrentTime() {
    if (this.staleTime !== null) return this.staleTime;
    if (this.reportStepS === null) return this.time;
    return Math.floor(this.time / this.reportStepS + 1e-9) * this.reportStepS;
  }
  setPlaybackRate(rate: number) {
    this.calls.push(`rate ${rate}`);
    this.rate = rate;
  }
  getAvailablePlaybackRates() {
    return this.rates;
  }
  /** Plays `seconds` of video time if playing. */
  advance(seconds: number) {
    if (this.playing) this.time += seconds * this.rate;
  }
}

/** Manual requestAnimationFrame. */
class FakeFrames implements FrameScheduler {
  private queue = new Map<number, () => void>();
  private nextId = 1;
  clock = 0;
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
  /** Runs one frame after the player advanced by `seconds`. */
  frame(player: FakePlayer, seconds = 1 / 60) {
    player.advance(seconds);
    this.clock += seconds * 1000;
    const callbacks = [...this.queue.values()];
    this.queue.clear();
    for (const cb of callbacks) cb();
  }
  runFor(player: FakePlayer, seconds: number) {
    const steps = Math.ceil(seconds * 60);
    for (let i = 0; i < steps; i++) this.frame(player);
  }
}

function setup(padMs = 200, minRangeS = 0.5) {
  const player = new FakePlayer();
  const frames = new FakeFrames();
  const controller = createPlayerController(player, { padMs, minRangeS }, frames);
  return { player, frames, controller };
}

describe('player controller — sentence play (FR-021, R8)', () => {
  it('seeks to start − pad, plays, and stops at end + pad', () => {
    const { player, frames, controller } = setup(200);
    controller.playSentence({ start: 10, end: 12 });

    expect(player.calls).toContain('seek 9.80');
    expect(player.playing).toBe(true);
    expect(controller.playing).toBe(true);

    frames.runFor(player, 2.3); // 9.8 + 2.3 = 12.1 < 12.2
    expect(player.playing).toBe(true);

    frames.runFor(player, 0.2); // passes 12.2
    expect(player.playing).toBe(false);
    expect(player.calls.at(-1)).toBe('pause');
    expect(player.time).toBeGreaterThanOrEqual(12.2);
    expect(player.time).toBeLessThan(12.25);
    expect(controller.playing).toBe(false);
    expect(frames.pending).toBe(0);
  });

  it('never seeks before 0 for a sentence at the start of the video', () => {
    const { player, controller } = setup(200);
    controller.playSentence({ start: 0.1, end: 1 });
    expect(player.calls).toContain('seek 0.00');
  });

  it('sets the playback rate before playing', () => {
    const { player, controller } = setup();
    controller.playSentence({ start: 5, end: 6 }, 0.75);
    expect(player.calls.indexOf('rate 0.75')).toBeLessThan(player.calls.indexOf('play'));
  });

  it('does not stop early while a replay seek has not landed yet', () => {
    const { player, frames, controller } = setup(200);
    controller.playSentence({ start: 10, end: 12 });
    frames.runFor(player, 2.5); // stopped at ~12.2
    expect(player.playing).toBe(false);

    // Replay: the player still reports the old time for a few frames.
    player.staleTime = 12.21;
    controller.playSentence({ start: 10, end: 12 });
    frames.runFor(player, 0.1);
    expect(player.playing).toBe(true);

    player.staleTime = null;
    frames.runFor(player, 1);
    expect(player.playing).toBe(true);
    frames.runFor(player, 1.5);
    expect(player.playing).toBe(false);
  });

  it('stop() pauses and ends the loop; a new play replaces the old one', () => {
    const { player, frames, controller } = setup();
    controller.playSentence({ start: 10, end: 12 });
    controller.playSentence({ start: 20, end: 21 });
    expect(frames.pending).toBe(1);
    controller.stop();
    expect(player.playing).toBe(false);
    expect(frames.pending).toBe(0);
  });

  it('notifies listeners when playback starts and stops', () => {
    const { player, frames, controller } = setup();
    const states: boolean[] = [];
    const unsubscribe = controller.subscribe((p) => states.push(p));
    controller.playSentence({ start: 1, end: 1.5 });
    frames.runFor(player, 1);
    expect(states).toEqual([true, false]);
    unsubscribe();
  });

  it('stops anyway when the end is never reached (end of the video)', () => {
    const { player, frames, controller } = setup();
    controller.playSentence({ start: 1, end: 2 });
    player.staleTime = 1.5; // time stuck (video ended before end + pad)
    frames.runFor(player, 10);
    expect(player.playing).toBe(false);
    expect(frames.pending).toBe(0);
  });
});

describe('player controller — a coarse player clock (YouTube iframe)', () => {
  it('stops on time although the player reports its time only every 250 ms', () => {
    const { player, frames, controller } = setup(200);
    player.reportStepS = 0.25;
    controller.playSentence({ start: 10, end: 12 });
    frames.runFor(player, 2.6);
    expect(player.playing).toBe(false);
    // Without the estimate it stops only at the next report, up to 250 ms after 12.2
    expect(player.time).toBeGreaterThanOrEqual(12.2);
    expect(player.time).toBeLessThan(12.25);
  });

  it('uses the playback rate in the estimate', () => {
    const { player, frames, controller } = setup(200);
    player.reportStepS = 0.25;
    controller.playSentence({ start: 10, end: 11 }, 0.5);
    frames.runFor(player, 2.0); // 9.8 + 1.0 = 10.8 < 11.2
    expect(player.playing).toBe(true);
    frames.runFor(player, 1.0);
    expect(player.playing).toBe(false);
    expect(player.time).toBeGreaterThanOrEqual(11.2);
    expect(player.time).toBeLessThan(11.22);
  });

  it('does not stop early when the time stops moving (buffering)', () => {
    const { player, frames, controller } = setup(200);
    controller.playSentence({ start: 10, end: 12 });
    frames.runFor(player, 0.5); // landed, at ~10.3
    player.staleTime = 10.3; // stuck for a whole second
    frames.runFor(player, 1);
    expect(player.playing).toBe(true);
  });
});

describe('player controller — padding stays inside the silence (FR-021, #20261211-165505)', () => {
  it('stops at the middle of a short silence before the next sentence', () => {
    const { player, frames, controller } = setup(200);
    controller.playSentence({ start: 1, end: 2.1, nextStart: 2.18 });
    frames.runFor(player, 1.25); // 0.8 + 1.25 = 2.05
    expect(player.playing).toBe(true);
    frames.runFor(player, 0.15); // passes 2.14, the middle of 2.10–2.18
    expect(player.playing).toBe(false);
    expect(player.time).toBeGreaterThanOrEqual(2.14);
    expect(player.time).toBeLessThan(2.16);
  });

  it('starts at the middle of a short silence after the previous sentence', () => {
    const { player, controller } = setup(200);
    controller.playSentence({ start: 2.18, end: 4, prevEnd: 2.1 });
    expect(player.calls).toContain('seek 2.14');
  });

  it('uses no padding on a side where the neighbour touches or overlaps', () => {
    const touching = setup(200);
    touching.controller.playSentence({ start: 5, end: 6, prevEnd: 5, nextStart: 6 });
    expect(touching.player.calls).toContain('seek 5.00');
    touching.frames.runFor(touching.player, 1.01);
    expect(touching.player.playing).toBe(false);
    expect(touching.player.time).toBeLessThan(6.03);

    const overlapping = setup(200);
    overlapping.controller.playSentence({ start: 5, end: 6, prevEnd: 5.1 });
    expect(overlapping.player.calls).toContain('seek 5.00');
  });

  it('keeps the full padding when the silence is long', () => {
    const { player, frames, controller } = setup(200);
    controller.playSentence({ start: 10, end: 12, prevEnd: 9, nextStart: 13 });
    expect(player.calls).toContain('seek 9.80');
    frames.runFor(player, 2.3);
    expect(player.playing).toBe(true);
    frames.runFor(player, 0.2);
    expect(player.playing).toBe(false);
    expect(player.time).toBeGreaterThanOrEqual(12.2);
  });

  it('limits a replayed range that ends at the sentence end the same way', () => {
    const { player, frames, controller } = setup(200);
    controller.playRange({ start: 10, end: 16, nextStart: 16.1 }, { fromS: 15, toS: 16 });
    frames.runFor(player, 1.15); // 14.8 + 1.15 = 15.95
    expect(player.playing).toBe(true);
    frames.runFor(player, 0.15); // passes 16.05
    expect(player.playing).toBe(false);
    expect(player.time).toBeLessThan(16.08);
  });
});

describe('player controller — time-range replay (FR-023, clarification Q4)', () => {
  it('plays only the chosen range, with the same stop loop', () => {
    const { player, frames, controller } = setup(200);
    const played = controller.playRange({ start: 10, end: 16 }, { fromS: 13.2, toS: 15 });
    expect(played).toEqual({ fromS: 13.2, toS: 15 });
    expect(player.calls).toContain('seek 13.00');
    frames.runFor(player, 2.1); // 13.0 + 2.1 = 15.1 < 15.2
    expect(player.playing).toBe(true);
    frames.runFor(player, 0.2);
    expect(player.playing).toBe(false);
  });
});

describe('clampRange', () => {
  const sentence = { start: 10, end: 16 };

  it('keeps a valid range', () => {
    expect(clampRange(sentence, { fromS: 11, toS: 13 }, 0.5)).toEqual({ fromS: 11, toS: 13 });
  });

  it('limits a range that reaches outside the sentence', () => {
    expect(clampRange(sentence, { fromS: 8, toS: 20 }, 0.5)).toEqual({ fromS: 10, toS: 16 });
  });

  it('swaps reversed handles', () => {
    expect(clampRange(sentence, { fromS: 14, toS: 12 }, 0.5)).toEqual({ fromS: 12, toS: 14 });
  });

  it('applies the minimum length', () => {
    expect(clampRange(sentence, { fromS: 12, toS: 12.1 }, 0.5)).toEqual({ fromS: 12, toS: 12.5 });
  });

  it('applies the minimum length at the end of the sentence by moving the start back', () => {
    expect(clampRange(sentence, { fromS: 15.9, toS: 16 }, 0.5)).toEqual({ fromS: 15.5, toS: 16 });
  });

  it('uses the whole sentence when it is shorter than the minimum length', () => {
    expect(clampRange({ start: 3, end: 3.3 }, { fromS: 3.1, toS: 3.2 }, 0.5)).toEqual({ fromS: 3, toS: 3.3 });
  });
});

describe('speedOptions (FR-024)', () => {
  it('offers the intersection of 0.5 / 0.75 / 1 with the available rates', () => {
    expect(speedOptions([0.25, 0.5, 0.75, 1, 1.25, 2])).toEqual([0.5, 0.75, 1]);
    expect(speedOptions([0.5, 1, 2])).toEqual([0.5, 1]);
  });

  it('falls back to 1x when the player reports no usable rates', () => {
    expect(speedOptions([])).toEqual([1]);
    expect(speedOptions([1.5, 2])).toEqual([1]);
  });
});

describe('playerConfigFrom (Principle VII)', () => {
  it('reads player.padMs and player.minRangeS from the learner config', () => {
    expect(playerConfigFrom({ player: { padMs: 180, minRangeS: 0.8 } })).toEqual({
      padMs: 180,
      minRangeS: 0.8,
    });
  });

  it('uses the defaults for a missing or invalid config', () => {
    expect(playerConfigFrom(undefined)).toEqual(DEFAULT_PLAYER_CONFIG);
    expect(playerConfigFrom({ player: { padMs: 'x', minRangeS: -1 } })).toEqual(DEFAULT_PLAYER_CONFIG);
  });

  it('keeps the pad inside 150–250 ms', () => {
    expect(playerConfigFrom({ player: { padMs: 1000 } }).padMs).toBe(250);
    expect(playerConfigFrom({ player: { padMs: 10 } }).padMs).toBe(150);
  });
});

/** The fake player with the events and the rate reading of the listening mode. */
class ListeningPlayer extends FakePlayer {
  private listeners = new Set<(event: PlaybackEvent) => void>();
  onPlaybackEvent(listener: (event: PlaybackEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  emit(event: PlaybackEvent) {
    for (const l of this.listeners) l(event);
  }
  getPlaybackRate() {
    return this.rate;
  }
  get subscribers() {
    return this.listeners.size;
  }
}

describe('player controller — listening mode (spec 007 T038, research R6)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function listening() {
    const player = new ListeningPlayer();
    const frames = new FakeFrames();
    const controller = createPlayerController(player, DEFAULT_PLAYER_CONFIG, frames);
    const onProgress = vi.fn<(s: number) => void>();
    const onEnded = vi.fn();
    const handlers = { onProgress, onEnded };
    /** Media, clock and timers move together. */
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds * 10); i++) {
        player.advance(0.1);
        frames.clock += 100;
        vi.advanceTimersByTime(100);
      }
    };
    const position = () => onProgress.mock.calls.at(-1)?.[0] ?? Number.NaN;
    return { player, frames, controller, onProgress, onEnded, handlers, run, position };
  }

  it('plays from a position at a rate, without a stop time and without animation frames', () => {
    const { player, frames, controller, handlers, run, position, onEnded } = listening();
    controller.playFull(0, 0.75, handlers);
    expect(player.calls).toEqual(['rate 0.75', 'seek 0.00', 'play']);
    expect(controller.playing).toBe(true);
    expect(frames.pending).toBe(0);
    run(60);
    expect(player.playing).toBe(true);
    expect(position()).toBeCloseTo(45, 0);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('pauses and resumes from the same place; reports playing', () => {
    const { player, controller, handlers, run, position, onProgress } = listening();
    const seen: boolean[] = [];
    controller.subscribe((p) => seen.push(p));
    controller.playFull(0, 1, handlers);
    run(5);
    controller.pause();
    expect(player.playing).toBe(false);
    expect(controller.playing).toBe(false);
    const reports = onProgress.mock.calls.length;
    run(10);
    expect(onProgress).toHaveBeenCalledTimes(reports);
    controller.resume();
    expect(player.playing).toBe(true);
    run(2);
    expect(position()).toBeCloseTo(7, 0);
    expect(seen).toEqual([true, false, true]);
    // No seek back and no new start: only the first one.
    expect(player.calls.filter((c) => c.startsWith('seek'))).toEqual(['seek 0.00']);
  });

  it('ends on the player event, not on a time', () => {
    const { player, controller, handlers, run, onEnded } = listening();
    controller.playFull(0, 1, handlers);
    run(10);
    player.playing = false;
    player.emit('ended');
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(controller.playing).toBe(false);
    player.emit('ended');
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('follows a pause and a play made on the video itself', () => {
    const { player, controller, handlers, run, position } = listening();
    controller.playFull(0, 1, handlers);
    run(3);
    player.playing = false;
    player.emit('paused');
    expect(controller.playing).toBe(false);
    player.playing = true;
    player.emit('playing');
    expect(controller.playing).toBe(true);
    run(2);
    expect(position()).toBeCloseTo(5, 0);
  });

  it('puts playback back after a jump forward or back (no seeking before submit)', () => {
    const { player, controller, handlers, run, position, onEnded } = listening();
    controller.playFull(0, 1, handlers);
    run(10);
    player.time = 80;
    run(0.5);
    expect(player.calls.at(-1)).toBe('seek 10.00');
    run(2);
    expect(position()).toBeLessThan(13);
    player.time = 1;
    run(0.5);
    expect(player.time).toBeGreaterThan(11);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('does not treat a jump to the end as the end of the listen', () => {
    const { player, controller, handlers, run, onEnded } = listening();
    controller.playFull(0, 1, handlers);
    run(10);
    player.time = 600;
    player.playing = false;
    player.emit('ended');
    expect(onEnded).not.toHaveBeenCalled();
    expect(player.calls.slice(-2)).toEqual(['seek 10.00', 'play']);
  });

  it('keeps the position when the pause was followed by a move', () => {
    const { player, controller, handlers, run } = listening();
    controller.playFull(0, 1, handlers);
    run(10);
    controller.pause();
    player.time = 90;
    controller.resume();
    expect(player.time).toBeCloseTo(10, 0);
  });

  it('restores the rate when it is changed on the player', () => {
    const { player, controller, handlers, run } = listening();
    controller.playFull(0, 1, handlers);
    run(2);
    player.rate = 2;
    run(0.5);
    expect(player.rate).toBe(1);
    controller.setRate(0.75);
    expect(player.rate).toBe(0.75);
    run(1);
    expect(player.rate).toBe(0.75);
  });

  it('plays a short part and stops at its end', () => {
    const { player, controller, handlers, run, onEnded } = listening();
    controller.playFull(20, 1, { ...handlers, toS: 50 });
    run(29);
    expect(player.playing).toBe(true);
    run(1.5);
    expect(player.playing).toBe(false);
    expect(player.time).toBeGreaterThanOrEqual(50);
    expect(player.time).toBeLessThan(50.4);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('waits for a seek that has not landed before judging the position', () => {
    const { player, controller, handlers, run, position } = listening();
    player.time = 300;
    player.staleTime = 300;
    controller.playFull(20, 1, { ...handlers, toS: 50 });
    run(1);
    expect(player.playing).toBe(true);
    expect(player.calls.filter((c) => c.startsWith('seek'))).toEqual(['seek 20.00']);
    player.staleTime = null;
    run(2);
    expect(position()).toBeGreaterThan(20);
    expect(position()).toBeLessThan(25);
  });

  it('does not take a slow start as the position of a resumed listen (FR-022)', () => {
    const { player, controller, handlers, run, position, onProgress } = listening();
    player.staleTime = 0; // YouTube still starting
    controller.playFull(300, 1, handlers);
    run(6);
    expect(onProgress).not.toHaveBeenCalled();
    player.staleTime = null;
    player.time = 300.2;
    run(1);
    const seeks = player.calls.filter((c) => c.startsWith('seek'));
    expect(new Set(seeks)).toEqual(new Set(['seek 300.00']));
    expect(position()).toBeGreaterThanOrEqual(300);
  });

  it('accepts a landing a few seconds before the target (a keyframe)', () => {
    const { player, controller, handlers, run, position } = listening();
    player.staleTime = 295;
    controller.playFull(300, 1, handlers);
    run(6);
    expect(position()).toBe(295);
    expect(player.calls.filter((c) => c.startsWith('seek'))).toEqual(['seek 300.00']);
  });

  it('stop() ends the listening: no more reports and no end', () => {
    const { player, controller, handlers, run, onProgress, onEnded } = listening();
    controller.playFull(0, 1, handlers);
    run(1);
    controller.stop();
    const reports = onProgress.mock.calls.length;
    player.emit('ended');
    run(3);
    expect(player.playing).toBe(false);
    expect(onProgress).toHaveBeenCalledTimes(reports);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('a guarded player pauses a play that the app did not start', () => {
    const { player, controller, handlers } = listening();
    player.playing = true;
    player.emit('playing');
    expect(player.playing).toBe(true); // not guarded: as before

    controller.setGuard(true);
    player.playing = true;
    player.emit('playing');
    expect(player.playing).toBe(false);

    controller.playFull(0, 1, handlers);
    player.emit('playing');
    expect(player.playing).toBe(true);
    controller.stop();
    player.playing = true;
    player.emit('playing');
    expect(player.playing).toBe(false);
  });

  it('a guard that starts late pauses a video already started', () => {
    const { player, controller } = listening();
    player.time = 0.8;
    player.playing = true;
    controller.setGuard(true);
    expect(player.playing).toBe(false);
  });

  it('the guard leaves sentence playback alone', () => {
    const { player, controller } = listening();
    controller.setGuard(true);
    controller.playSentence({ start: 10, end: 12 });
    player.emit('playing');
    expect(player.playing).toBe(true);
  });

  it('a sentence play ends the listening', () => {
    const { controller, handlers, run, onProgress } = listening();
    controller.playFull(0, 1, handlers);
    run(1);
    controller.playSentence({ start: 10, end: 12 });
    const reports = onProgress.mock.calls.length;
    run(1);
    expect(onProgress).toHaveBeenCalledTimes(reports);
  });

  it('can be suspended and restored around a new media source', () => {
    const { player, controller, handlers, run, position } = listening();
    expect(controller.suspendListening()).toBeNull();
    controller.playFull(0, 0.75, handlers);
    run(8);
    const restore = controller.suspendListening();
    expect(controller.playing).toBe(false);
    player.playing = false;
    player.time = 0;
    player.rate = 1; // load() resets the rate
    run(2);
    restore?.();
    expect(player.playing).toBe(true);
    expect(player.rate).toBe(0.75);
    expect(player.time).toBeCloseTo(6, 0);
    run(4);
    expect(position()).toBeCloseTo(9, 0);
  });

  it('a restore after stop() does nothing', () => {
    const { player, controller, handlers, run } = listening();
    controller.playFull(0, 1, handlers);
    run(1);
    const restore = controller.suspendListening();
    controller.stop();
    restore?.();
    expect(player.playing).toBe(false);
  });

  it('dispose() leaves no timer and no subscription', () => {
    const { player, controller, handlers } = listening();
    controller.playFull(0, 1, handlers);
    controller.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(player.subscribers).toBe(0);
  });
});
