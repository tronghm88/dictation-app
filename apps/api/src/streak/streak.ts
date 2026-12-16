/**
 * Streaks and heatmap from `daily_activity` (FR-074), as pure functions on local days
 * (`YYYY-MM-DD`). Computed on read (research R11).
 */
import { addDays } from '../common/time/local-day';

export interface ActivityDay {
  date: string;
  activeSeconds: number;
  lessonsCompleted: number;
  sentencesDone: number;
  cardsReviewed: number;
  qualified: boolean;
}

export interface HeatmapDay extends Omit<ActivityDay, 'activeSeconds'> {
  activeMinutes: number;
}

/** Study days in a row up to today, or up to yesterday while today does not count yet. */
export function currentStreak(studyDays: readonly string[], today: string): number {
  const days = new Set(studyDays);
  let day = days.has(today) ? today : addDays(today, -1);
  let length = 0;
  for (; days.has(day); day = addDays(day, -1)) length++;
  return length;
}

export function longestStreak(studyDays: readonly string[]): number {
  let longest = 0;
  let length = 0;
  let expected = '';
  for (const day of [...studyDays].sort()) {
    length = day === expected ? length + 1 : 1;
    longest = Math.max(longest, length);
    expected = addDays(day, 1);
  }
  return longest;
}

/** First of the `days` days that end today. */
export const heatmapStart = (today: string, days: number): string => addDays(today, 1 - days);

/** The days with activity in the last `days` days, oldest first. */
export function heatmap(rows: readonly ActivityDay[], today: string, days: number): HeatmapDay[] {
  const from = heatmapStart(today, days);
  return rows
    .filter((r) => r.date >= from && r.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ activeSeconds, ...r }) => ({ ...r, activeMinutes: Math.floor(activeSeconds / 60) }));
}
