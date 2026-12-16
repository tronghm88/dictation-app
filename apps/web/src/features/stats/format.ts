// Vietnamese formats shared by the statistics and the reports pages.

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 });

/** "67,5" */
export const formatNumber = (value: number): string => number.format(value);
/** 0.8123 → "81,2%" */
export const formatPercent = (value: number): string => percent.format(value);

/** "2026-12-07" → "07/12/2026". Local days of the api: no `Date`, so no time zone can move them. */
export function formatLocalDay(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}
/** "2026-12-07" → "07/12" */
export const formatShortDay = (day: string): string => formatLocalDay(day).slice(0, 5);
