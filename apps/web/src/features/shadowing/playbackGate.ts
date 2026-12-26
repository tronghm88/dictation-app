// Spec 008 research R3: "playing" is set before the video moves, and buffering sends no event, so
// the recorder follows the position itself.

export interface PlaybackGateOptions {
  now(): number;
  /** No increase of the position for this long is a stall. */
  stallMs?: number;
  /** A hidden page has slowed timers: no stall is declared there. */
  isHidden?: () => boolean;
  /** The position moves: at the start and after each stall. */
  onAdvance(positionS: number): void;
  onStall(): void;
}

export interface PlaybackGate {
  /** The position the player reports. */
  progress(positionS: number): void;
  /** Call on a timer: a stalled player may report nothing at all. */
  check(): void;
  /** Forgets the position, for example on a pause by the learner. */
  reset(): void;
}

export function createPlaybackGate({
  now,
  stallMs = 1500,
  isHidden = () => false,
  onAdvance,
  onStall,
}: PlaybackGateOptions): PlaybackGate {
  let last: number | null = null;
  let advancing = false;
  let movedAt = 0;
  let wasHidden = false;

  return {
    progress(positionS) {
      const moved = last !== null && positionS > last;
      last = positionS;
      if (!moved) return;
      movedAt = now();
      if (advancing) return;
      advancing = true;
      onAdvance(positionS);
    },
    check() {
      if (isHidden()) {
        wasHidden = true;
        return;
      }
      // Shown again: the time it was hidden does not count.
      if (wasHidden) movedAt = now();
      wasHidden = false;
      if (advancing && now() - movedAt >= stallMs) {
        advancing = false;
        onStall();
      }
    },
    reset() {
      last = null;
      advancing = false;
      wasHidden = false;
    },
  };
}
