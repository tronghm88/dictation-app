import { describe, expect, it } from 'vitest';
import type { HeatmapDay } from './heatmapModel';
import { buildCalendar, dayLabel } from './heatmapModel';

const day = (date: string, over: Partial<HeatmapDay> = {}): HeatmapDay => ({
  date,
  activeMinutes: 12,
  lessonsCompleted: 0,
  sentencesDone: 5,
  cardsReviewed: 0,
  qualified: false,
  ...over,
});

describe('buildCalendar', () => {
  const { weeks, months } = buildCalendar('2026-12-16', [
    day('2026-12-14', { qualified: true }),
    day('2026-12-15'),
  ]);
  const cells = weeks.flat().filter((c) => c !== null);

  it('has the last 365 days in weeks that start on Monday', () => {
    expect(cells).toHaveLength(365);
    expect(cells[0]?.date).toBe('2025-12-17');
    expect(cells.at(-1)?.date).toBe('2026-12-16');
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    // 2025-12-17 and 2026-12-16 are Wednesdays
    expect(weeks[0]?.map((c) => c?.date ?? null).slice(0, 3)).toEqual([null, null, '2025-12-17']);
    expect(weeks.at(-1)?.map((c) => c?.date ?? null)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', null, null, null, null]);
  });

  it('knows study days, days with some activity and days without', () => {
    expect(weeks.at(-1)?.slice(0, 3).map((c) => c?.level)).toEqual(['study', 'some', 'none']);
  });

  it('puts each month label on the week with its first day; January shows the year', () => {
    expect(months.map((m) => m.label)).toEqual(
      ['Th1 2026', 'Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'Th8', 'Th9', 'Th10', 'Th11', 'Th12'],
    );
    for (const [i, m] of months.entries()) {
      const first = `2026-${String(i + 1).padStart(2, '0')}-01`;
      expect(weeks[m.week]?.some((c) => c?.date === first)).toBe(true);
    }
  });
});

describe('dayLabel', () => {
  it('describes a day in words', () => {
    expect(dayLabel({ date: '2026-12-14', level: 'study', day: day('2026-12-14', { activeMinutes: 31, lessonsCompleted: 1, cardsReviewed: 4 }) })).toBe(
      'Thứ Hai, 14/12/2026: ngày học · 31 phút · 5 câu · 1 bài hoàn thành · 4 thẻ',
    );
    expect(dayLabel({ date: '2026-12-13', level: 'some', day: day('2026-12-13') })).toBe(
      'Chủ Nhật, 13/12/2026: chưa đủ để tính · 12 phút · 5 câu',
    );
    expect(dayLabel({ date: '2026-12-12', level: 'none' })).toBe('Thứ Bảy, 12/12/2026: không học');
  });
});
