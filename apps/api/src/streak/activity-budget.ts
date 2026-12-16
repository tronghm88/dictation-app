import { Injectable } from '@nestjs/common';

/** The largest `activeSeconds` of one call (contract), and what a learner not seen before may send at once. */
export const MAX_CALL_S = 120;
/** A client may report this much later, e.g. after failed sends; it keeps no more than this itself. */
const MAX_SAVED_S = 600;

/**
 * Active seconds a learner may still report (FR-071): they grow with the real time, so two tabs or
 * repeated calls together never record more than the time that passed (plus the first call).
 * In memory like the login limiter: one api instance only (R13); after a restart a learner starts
 * again with one call. One small entry per active learner, so the map needs no clean-up.
 */
@Injectable()
export class ActivityBudget {
  private readonly learners = new Map<string, { leftS: number; atMs: number }>();

  /** Takes up to `seconds` and returns the whole seconds that may be recorded. */
  take(userId: string, seconds: number, nowMs: number): number {
    const seen = this.learners.get(userId);
    // a clock that goes back must not give the same time twice
    const atMs = Math.max(nowMs, seen?.atMs ?? nowMs);
    const leftS = seen ? Math.min(MAX_SAVED_S, seen.leftS + (atMs - seen.atMs) / 1000) : MAX_CALL_S;
    const taken = Math.min(seconds, Math.floor(leftS));
    this.learners.set(userId, { leftS: leftS - taken, atMs });
    return taken;
  }

  /** The seconds could not be stored: the client sends them again. */
  giveBack(userId: string, seconds: number): void {
    const seen = this.learners.get(userId);
    if (seen) seen.leftS = Math.min(MAX_SAVED_S, seen.leftS + seconds);
  }
}
