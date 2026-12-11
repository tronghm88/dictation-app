import type { ServerDefaults } from '../common/config/config';

/**
 * Leitner scheduling (F-26, FR-054, data-model.md §3). Pure functions (Principle IV).
 * Five boxes; a new card is in box 1 and due at once; "Remember" moves it up one box (box 5
 * stays at 5); "Forget" sends it back to box 1; due = reviewed_at + interval[box] days.
 */

export const LEITNER_BOXES = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CardSchedule {
  box: number;
  dueAt: Date;
}

export function newCard(createdAt: Date): CardSchedule {
  return { box: 1, dueAt: createdAt };
}

export function scheduleReview(
  box: number,
  remembered: boolean,
  reviewedAt: Date,
  intervalsDays: readonly number[],
): CardSchedule {
  if (!Number.isInteger(box) || box < 1 || box > LEITNER_BOXES) throw new RangeError(`box must be 1–${LEITNER_BOXES}`);
  const next = remembered ? Math.min(box + 1, LEITNER_BOXES) : 1;
  const days = intervalsDays[next - 1];
  if (days === undefined) throw new RangeError(`no interval for box ${next}`);
  return { box: next, dueAt: new Date(reviewedAt.getTime() + days * DAY_MS) };
}

/**
 * Intervals for a learner: `users.settings.leitner.intervalsDays` when it is five positive whole
 * numbers, else the server default (Principle VII; a bad stored value never breaks reviews).
 */
export function leitnerIntervals(settings: unknown, defaults: Pick<ServerDefaults, 'leitner'>): number[] {
  const leitner = isObj(settings) ? settings.leitner : undefined;
  const custom = isObj(leitner) ? leitner.intervalsDays : undefined;
  const valid =
    Array.isArray(custom) &&
    custom.length === LEITNER_BOXES &&
    custom.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 1);
  return valid ? [...(custom as number[])] : [...defaults.leitner.intervalsDays];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
