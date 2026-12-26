// Active study time of one page (US7, FR-071, research R11).
// - Time is counted between two interactions, and only when they are at most `idleGapS` apart:
//   a longer gap does not count at all. An open gap is not sent, because it may become too long.
// - The seconds come from the clock at each interaction, never from timer ticks, so timers that
//   the browser slows down cannot change them.

/** The largest `activeSeconds` of one `POST /activity` (contract). */
const MAX_CALL_S = 120;
/** What is kept at most while sends fail; the api accepts no larger catch-up either. */
export const MAX_PENDING_S = 600;

export interface ActivityCounterDeps {
  /** Milliseconds of a steady clock. */
  now(): number;
  /** Rejects when the seconds were not recorded. */
  send(seconds: number): Promise<void>;
}

export class ActivityCounter {
  private idleGapS = 120;
  private readonly deps: ActivityCounterDeps;
  private lastMs: number | null = null;
  private pendingMs = 0;
  private flushing = false;

  constructor(deps: ActivityCounterDeps) {
    this.deps = deps;
  }

  setIdleGap(seconds: number) {
    this.idleGapS = seconds;
  }

  /** The learner did something. */
  interact() {
    const now = this.deps.now();
    if (this.lastMs !== null) {
      const gap = now - this.lastMs;
      if (gap > 0 && gap <= this.idleGapS * 1000) this.keep(gap);
    }
    this.lastMs = now;
  }

  /** The learner leaves (hidden tab, other window, other page): nothing counts until `interact`. */
  pause() {
    if (this.lastMs === null) return;
    this.interact();
    this.lastMs = null;
  }

  /** Like `pause`, but the time since the last interaction is not counted (spec 008). */
  drop() {
    this.lastMs = null;
  }

  /** Sends what is counted, one call after the other; a failed call stays for the next flush. */
  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (let s = this.take(); s > 0; s = this.take()) {
        if (!(await this.sendOrKeep(s))) break;
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Like `flush`, but starts every call at once: the page may be gone before the first answer. */
  async flushNow(): Promise<void> {
    const calls: Promise<boolean>[] = [];
    for (let s = this.take(); s > 0; s = this.take()) calls.push(this.sendOrKeep(s));
    await Promise.all(calls);
  }

  private take(): number {
    const seconds = Math.min(MAX_CALL_S, Math.floor(this.pendingMs / 1000));
    this.pendingMs -= seconds * 1000;
    return seconds;
  }

  private async sendOrKeep(seconds: number): Promise<boolean> {
    try {
      await this.deps.send(seconds);
      return true;
    } catch {
      this.keep(seconds * 1000);
      return false;
    }
  }

  private keep(ms: number) {
    this.pendingMs = Math.min(MAX_PENDING_S * 1000, this.pendingMs + ms);
  }
}
