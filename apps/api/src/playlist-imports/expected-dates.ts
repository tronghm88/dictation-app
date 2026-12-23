/**
 * Expected start and end dates of playlist imports (spec 006 research R7). An estimate only: the
 * worker takes at most `PLAYLIST_DAILY_BUDGET` playlist videos a day, and only when no single job
 * is waiting (research R4). Day 0 is today (quota time zone).
 */

/**
 * The days (0 = today) of the first and last own item, when `ahead` waiting items of earlier
 * imports go first. Today has `budget − usedToday` slots left (never below 0), every later day
 * `budget`. `null` when there is no own waiting item or no budget.
 */
export function expectedDays(
  ahead: number,
  own: number,
  budget: number,
  usedToday: number,
): { startDay: number; endDay: number } | null {
  if (own <= 0 || budget <= 0) return null;
  const leftToday = Math.max(0, budget - usedToday);
  const dayOf = (i: number): number => (i < leftToday ? 0 : 1 + Math.floor((i - leftToday) / budget));
  return { startDay: dayOf(ahead), endDay: dayOf(ahead + own - 1) };
}

/** `day` (`YYYY-MM-DD`) plus `days` calendar days. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** An unfinished confirmed import, in `confirmed_at` order. */
export interface QueueEntry {
  id: string;
  state: 'queued' | 'running' | 'paused';
  /** its items in state `waiting` */
  waiting: number;
}

export interface QueueInfo {
  /** 1 = next after the running import; null when the import is not `queued` */
  queuePosition: number | null;
  expectedStart: string | null;
  expectedEnd: string | null;
}

/**
 * Queue position and dates of each confirmed import. The running import goes first, then the
 * others in the given (`confirmed_at`) order. A paused import blocks the queue when it reaches
 * the head (research R4), so it and every import after it have no dates.
 */
export function queueInfo(
  entries: readonly QueueEntry[],
  budget: number,
  usedToday: number,
  today: string,
): Map<string, QueueInfo> {
  const ordered = [...entries.filter((e) => e.state === 'running'), ...entries.filter((e) => e.state !== 'running')];
  const out = new Map<string, QueueInfo>();
  let ahead = 0;
  let position = 0;
  let blocked = false;
  for (const e of ordered) {
    if (e.state !== 'running') position += 1;
    if (e.state === 'paused') blocked = true;
    const days = blocked ? null : expectedDays(ahead, e.waiting, budget, usedToday);
    out.set(e.id, {
      queuePosition: e.state === 'queued' ? position : null,
      expectedStart: days ? addDays(today, days.startDay) : null,
      expectedEnd: days ? addDays(today, days.endDay) : null,
    });
    ahead += e.waiting;
  }
  return out;
}
