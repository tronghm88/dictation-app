import type { Streak } from '../../api/types';

// Calendar of the last year for the heatmap (FR-074). Days are plain `YYYY-MM-DD` strings of the
// api (the learner's local days), so all date maths here is in UTC and never uses the browser's zone.

export type HeatmapDay = Streak['heatmap'][number];

/** `study` = the day counts; `some` = activity, but not enough. */
export type DayLevel = 'none' | 'some' | 'study';

export interface CalendarCell {
  date: string;
  level: DayLevel;
  day?: HeatmapDay;
}

export interface Calendar {
  /** Monday to Sunday; null outside the last year. */
  weeks: (CalendarCell | null)[][];
  /** Month labels with the index of their week. */
  months: { week: number; label: string }[];
}

/** The api sends the days of this period (`streak.heatmapDays`). */
const CALENDAR_DAYS = 365;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** 0 = Monday. */
const weekday = (ms: number) => (new Date(ms).getUTCDay() + 6) % 7;

export const levelOf = (day: HeatmapDay | undefined): DayLevel =>
  day === undefined ? 'none' : day.qualified ? 'study' : 'some';

export function buildCalendar(today: string, days: readonly HeatmapDay[]): Calendar {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const last = toMs(today);
  const first = last - (CALENDAR_DAYS - 1) * DAY_MS;
  const weeks: Calendar['weeks'] = [];
  const months: Calendar['months'] = [];
  for (let monday = first - weekday(first) * DAY_MS; monday <= last; monday += 7 * DAY_MS) {
    const week = Array.from({ length: 7 }, (_, i): CalendarCell | null => {
      const ms = monday + i * DAY_MS;
      if (ms < first || ms > last) return null;
      const date = toDate(ms);
      if (date.endsWith('-01')) {
        const month = Number(date.slice(5, 7));
        months.push({ week: weeks.length, label: month === 1 ? `Th1 ${date.slice(0, 4)}` : `Th${month}` });
      }
      const day = byDate.get(date);
      return { date, level: levelOf(day), day };
    });
    weeks.push(week);
  }
  return { weeks, months };
}

/** "16/12/2026" */
export const formatDate = (date: string) => date.split('-').reverse().join('/');

/** One day in words, for the line under the heatmap. */
export function dayLabel({ date, level, day }: CalendarCell): string {
  const name = `${WEEKDAYS[weekday(toMs(date))] ?? ''}, ${formatDate(date)}`;
  if (!day) return `${name}: không học`;
  const parts = [level === 'study' ? 'ngày học' : 'chưa đủ để tính', `${day.activeMinutes} phút`];
  if (day.sentencesDone > 0) parts.push(`${day.sentencesDone} câu`);
  if (day.lessonsCompleted > 0) parts.push(`${day.lessonsCompleted} bài hoàn thành`);
  if (day.cardsReviewed > 0) parts.push(`${day.cardsReviewed} thẻ`);
  return `${name}: ${parts.join(' · ')}`;
}
