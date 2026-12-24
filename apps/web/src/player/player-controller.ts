// Sentence playback on top of the YouTube IFrame player (FR-021, FR-023, FR-024, research R8).
// Pure logic with an injected player and frame scheduler, so it is tested with fakes (T064).

/** The part of `YT.Player` the controller uses. */
export interface PlayerLike {
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  getCurrentTime(): number;
  setPlaybackRate(rate: number): void;
  getAvailablePlaybackRates(): number[];
}

/** requestAnimationFrame + a clock in milliseconds. */
export interface FrameScheduler {
  request(cb: () => void): number;
  cancel(id: number): void;
  now(): number;
}

export interface PlayerConfig {
  /** Padding before the start and after the end of a sentence (`player.padMs`, 150–250). */
  padMs: number;
  /** Minimum length of a replayed time range (`player.minRangeS`). */
  minRangeS: number;
}

/** Sentence times in video seconds. */
export interface TimeSpan {
  start: number;
  end: number;
  /** End of the previous sentence; the padding before the start stops at the middle of the silence. */
  prevEnd?: number;
  /** Start of the next sentence; the padding after the end stops at the middle of the silence. */
  nextStart?: number;
}

/** A replayed time range in video seconds (same shape as `TimeRange` in the API contract). */
export interface TimeRange {
  fromS: number;
  toS: number;
}

export const DEFAULT_PLAYER_CONFIG: PlayerConfig = Object.freeze({ padMs: 200, minRangeS: 0.5 });
const PAD_MIN_MS = 150;
const PAD_MAX_MS = 250;

/** Speeds offered to the learner before limiting them to what the player supports (FR-024). */
export const SPEED_CHOICES: readonly number[] = [0.5, 0.75, 1];

/** Extra wall-clock time before the loop gives up waiting for the end (for example video end). */
const STOP_GRACE_MS = 3000;
/** How far before the start a reported time still counts as "the seek has landed". */
const SEEK_TOLERANCE_S = 0.3;
/**
 * The YouTube iframe reports its time only a few times per second, so the last reported time
 * can be up to that long behind the real one and the stop came late, into the next sentence.
 * Between two reports the loop adds the time that passed (times the rate). The estimate never
 * adds more than this, so a stuck clock (buffering) cannot stop a sentence early by more.
 */
const MAX_ESTIMATE_S = 0.25;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads `player.padMs` / `player.minRangeS` from the effective learner config (Principle VII). */
export function playerConfigFrom(config: unknown): PlayerConfig {
  const player =
    typeof config === 'object' && config !== null ? (config as { player?: unknown }).player : undefined;
  const raw = typeof player === 'object' && player !== null ? (player as Record<string, unknown>) : {};
  const padMs = isNumber(raw.padMs)
    ? Math.min(PAD_MAX_MS, Math.max(PAD_MIN_MS, raw.padMs))
    : DEFAULT_PLAYER_CONFIG.padMs;
  const minRangeS =
    isNumber(raw.minRangeS) && raw.minRangeS > 0 ? raw.minRangeS : DEFAULT_PLAYER_CONFIG.minRangeS;
  return { padMs, minRangeS };
}

/**
 * Limits a range to the sentence and applies the minimum length (spec edge case). Reversed
 * handles are swapped. A sentence shorter than the minimum gives the whole sentence.
 */
export function clampRange(sentence: TimeSpan, range: TimeRange, minRangeS: number): TimeRange {
  const { start, end } = sentence;
  const clamp = (v: number) => Math.min(end, Math.max(start, v));
  let fromS = clamp(Math.min(range.fromS, range.toS));
  let toS = clamp(Math.max(range.fromS, range.toS));
  if (end - start <= minRangeS) return { fromS: start, toS: end };
  if (toS - fromS < minRangeS) {
    toS = fromS + minRangeS;
    if (toS > end) {
      toS = end;
      fromS = end - minRangeS;
    }
  }
  return { fromS: round3(fromS), toS: round3(toS) };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Intersection of 0.5 / 0.75 / 1 with the player's rates; 1x when nothing matches. */
export function speedOptions(available: readonly number[]): number[] {
  const options = SPEED_CHOICES.filter((s) => available.some((a) => Math.abs(a - s) < 1e-9));
  return options.length > 0 ? options : [1];
}

export interface PlayerController {
  /** Plays one sentence with the pad at both ends and stops automatically. */
  playSentence(sentence: TimeSpan, rate?: number): void;
  /** Plays a range of the sentence (clamped) with the same stop loop; returns the played range. */
  playRange(sentence: TimeSpan, range: TimeRange, rate?: number): TimeRange;
  stop(): void;
  /** Where the media is now, in seconds (the lesson editor's playhead and "set to play position"). */
  currentTime(): number;
  readonly playing: boolean;
  subscribe(listener: (playing: boolean) => void): () => void;
  dispose(): void;
}

export const browserFrames: FrameScheduler = {
  request: (cb) => requestAnimationFrame(() => cb()),
  cancel: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
};

export function createPlayerController(
  player: PlayerLike,
  config: PlayerConfig = DEFAULT_PLAYER_CONFIG,
  frames: FrameScheduler = browserFrames,
): PlayerController {
  const padS = config.padMs / 1000;
  let frameId: number | null = null;
  let playing = false;
  const listeners = new Set<(playing: boolean) => void>();

  const setPlaying = (value: boolean) => {
    if (playing === value) return;
    playing = value;
    for (const l of listeners) l(value);
  };

  const cancelLoop = () => {
    if (frameId !== null) frames.cancel(frameId);
    frameId = null;
  };

  function play(sentence: TimeSpan, fromS: number, toS: number, rate: number) {
    cancelLoop();
    // The padding never reaches past the middle of the silence to a neighbour, so it does not play
    // a word of the previous or the next sentence (#20261211-165505).
    const { prevEnd, nextStart } = sentence;
    const lowest = prevEnd === undefined ? 0 : Math.min(sentence.start, (prevEnd + sentence.start) / 2);
    const highest =
      nextStart === undefined ? Infinity : Math.max(sentence.end, (sentence.end + nextStart) / 2);
    const startAt = Math.max(0, lowest, fromS - padS);
    const stopAt = Math.min(highest, toS + padS);
    // Give up after the expected duration plus a grace time (time stuck, video ended…).
    const deadline = frames.now() + ((stopAt - startAt) / rate) * 1000 + STOP_GRACE_MS;
    let landed = false;
    // Last reported time and when it was first seen, for the estimate between two reports.
    let reported = Number.NaN;
    let reportedAt = 0;

    player.setPlaybackRate(rate);
    player.seekTo(startAt, true);
    player.playVideo();
    setPlaying(true);

    const tick = () => {
      const t = player.getCurrentTime();
      const now = frames.now();
      if (t !== reported) {
        reported = t;
        reportedAt = now;
      }
      // Right after seekTo the player may still report the old position (for example the end of
      // the previous play). Only stop once the new position was seen inside the sentence.
      if (!landed && t >= startAt - SEEK_TOLERANCE_S && t < stopAt) landed = true;
      const estimate = t + Math.min(MAX_ESTIMATE_S, ((now - reportedAt) / 1000) * rate);
      if ((landed && estimate >= stopAt) || now > deadline) {
        frameId = null;
        player.pauseVideo();
        setPlaying(false);
        return;
      }
      frameId = frames.request(tick);
    };
    frameId = frames.request(tick);
  }

  return {
    playSentence(sentence, rate = 1) {
      play(sentence, sentence.start, sentence.end, rate);
    },
    playRange(sentence, range, rate = 1) {
      const clamped = clampRange(sentence, range, config.minRangeS);
      play(sentence, clamped.fromS, clamped.toS, rate);
      return clamped;
    },
    stop() {
      const wasLooping = frameId !== null;
      cancelLoop();
      if (wasLooping || playing) player.pauseVideo();
      setPlaying(false);
    },
    currentTime() {
      return player.getCurrentTime();
    },
    get playing() {
      return playing;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      cancelLoop();
      listeners.clear();
    },
  };
}
