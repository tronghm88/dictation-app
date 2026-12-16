/**
 * The quota day (spec 004 research R6, R7): a day starts at 00:00 in `QUOTA_TIME_ZONE`
 * (default `Asia/Ho_Chi_Minh`), whatever the server's own time zone (`process.env.TZ`) is.
 * Used for the learner's daily lesson quota and the workers' daily job cap.
 */
import { Prisma } from '@prisma/client';

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function localParts(epochMs: number, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(epochMs))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year!,
    month: out.month!,
    day: out.day!,
    hour: out.hour!,
    minute: out.minute!,
    second: out.second!,
  };
}

/** Local time minus UTC, in ms, at the instant `epochMs` (whole seconds). */
function offsetMs(epochMs: number, tz: string): number {
  const p = localParts(epochMs, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** The quota day of `now` in `tz`, as `YYYY-MM-DD`. */
export function quotaDay(now: Date, tz: string): string {
  const p = localParts(now.getTime(), tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** The quota day as a `Date` at 00:00 UTC, the value Prisma expects for a `@db.Date` column. */
export function quotaDayDate(now: Date, tz: string): Date {
  return new Date(`${quotaDay(now, tz)}T00:00:00.000Z`);
}

/** The instant the next quota day starts: the next 00:00 in `tz` after `now`. */
export function nextQuotaReset(now: Date, tz: string): Date {
  const p = localParts(now.getTime(), tz);
  // local midnight of the next day, written as if it were UTC, then shifted by the zone offset;
  // the second pass corrects the offset when a DST change lies between `now` and midnight
  const target = Date.UTC(p.year, p.month - 1, p.day + 1, 0, 0, 0);
  const first = target - offsetMs(target, tz);
  return new Date(target - offsetMs(first, tz));
}

/** The instant the local day `day` (`YYYY-MM-DD`) starts in `tz`: its 00:00. */
export function localDayStart(day: string, tz: string): Date {
  const target = Date.parse(`${day}T00:00:00.000Z`);
  const first = target - offsetMs(target, tz);
  return new Date(target - offsetMs(first, tz));
}

/** `instant` as an RFC 3339 time with the offset of `tz`, e.g. `2026-12-14T00:00:00+07:00` (whole seconds). */
export function formatInZone(instant: Date, tz: string): string {
  const p = localParts(instant.getTime(), tz);
  const offMin = Math.round(offsetMs(instant.getTime(), tz) / 60_000);
  const sign = offMin < 0 ? '-' : '+';
  const abs = Math.abs(offMin);
  return (
    `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** SQL for the current quota day in `tz`: `(now() AT TIME ZONE tz)::date` (tz is a bound parameter). */
export function quotaDaySql(tz: string): Prisma.Sql {
  return Prisma.sql`(now() AT TIME ZONE ${tz})::date`;
}
