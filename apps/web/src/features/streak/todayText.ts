import type { Streak } from '../../api/types';

/** What today still needs, or that it counts (spec 010 FR-021). */
export const todayText = (s: Pick<Streak, 'todayQualified' | 'todayActiveMinutes' | 'minActiveMinutes'>): string =>
  s.todayQualified
    ? 'Hôm nay đã được tính'
    : `Còn ${Math.max(1, s.minActiveMinutes - s.todayActiveMinutes)} phút nữa, hoặc xong một bài.`;
