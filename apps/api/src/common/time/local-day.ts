/**
 * Local calendar days as `YYYY-MM-DD` (FR-073: days are computed on the server in the learner's
 * time zone). The conversions from and to instants are in quota-day.ts.
 */
import { isTimeZone } from '../config/config';
import { localDayStart, quotaDay } from './quota-day';

/** The local day of `now` in `tz`. */
export const localDay = quotaDay;
export { localDayStart };

/** The learner's time zone, or `fallback` when the stored name is unknown to the runtime. */
export const userTimeZone = (timezone: string, fallback: string): string => (isTimeZone(timezone) ? timezone : fallback);

/** The value Prisma expects for a `@db.Date` column. */
export const dayToDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
export const dateToDay = (date: Date): string => date.toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  const d = dayToDate(day);
  d.setUTCDate(d.getUTCDate() + days);
  return dateToDay(d);
}

/** Monday of the week of `day`. */
export function weekStart(day: string): string {
  return addDays(day, -((dayToDate(day).getUTCDay() + 6) % 7));
}

/** First day of the month of `day`, moved by `months`. */
export function monthStart(day: string, months = 0): string {
  const d = dayToDate(day);
  return dateToDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)));
}
