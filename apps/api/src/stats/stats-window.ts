import { ProblemException } from '../common/http/problem';
import { addDays, dateToDay, dayToDate } from '../common/time/local-day';

/** Local days, both included. */
export interface StatsWindow {
  from: string;
  to: string;
}

/** Keeps one request cheap: a year, also a leap year. */
export const MAX_WINDOW_DAYS = 366;

/** Years 2000–2099: real practice dates, and no year with fewer or more than four digits after adding days. */
const DAY = /^20\d{2}-\d{2}-\d{2}$/;

const isDay = (value: string): boolean => {
  if (!DAY.test(value)) return false;
  const date = dayToDate(value);
  // 30 February is moved to March by some engines and refused by others
  return !Number.isNaN(date.getTime()) && dateToDay(date) === value;
};

const invalid = (path: string, message: string): ProblemException =>
  new ProblemException(400, { code: 'validation_error', title: 'Invalid query', errors: [{ path, message }] });

/** The window of `?from&to`. No `to` = today; no `from` = `defaultDays` days ending on `to`. */
export function parseStatsWindow(query: { from?: unknown; to?: unknown }, today: string, defaultDays: number): StatsWindow {
  const read = (name: 'from' | 'to'): string | undefined => {
    const value = query[name];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !isDay(value)) throw invalid(name, 'must be a date (YYYY-MM-DD)');
    return value;
  };
  const to = read('to') ?? today;
  const from = read('from') ?? addDays(to, 1 - defaultDays);
  if (from > to) throw invalid('from', 'must not be after "to"');
  if (from < addDays(to, 1 - MAX_WINDOW_DAYS)) throw invalid('from', `the window must not be longer than ${MAX_WINDOW_DAYS} days`);
  return { from, to };
}
