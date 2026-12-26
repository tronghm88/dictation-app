/**
 * The fire: the learner's current rhythm, 0 to 100 (spec 010 FR-018, FR-019, research R3). A pure
 * function of the study days (`YYYY-MM-DD`); nothing is stored.
 */
export interface FireRule {
  risePercent: number;
  fadeDays: number;
  fadePower: number;
}

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Study days, oldest first, once each; a day after `today` (the learner moved west) counts as today. */
const ordered = (studyDays: readonly string[], today: string) =>
  [...new Set(studyDays.map((d) => (d > today ? today : d)))].sort();

/** Full days without study since the last study day. Today is not a missed day until it is over. */
export function missedDays(studyDays: readonly string[], today: string): number {
  const last = ordered(studyDays, today).pop();
  return last === undefined ? 0 : Math.max(0, daysBetween(last, today) - 1);
}

/**
 * The fade starts from the whole number shown on the last study day, so the learner can follow it
 * from the screen (clarification 2026-12-26); without a missed day the exact value is kept.
 */
function faded(value: number, missed: number, { fadeDays, fadePower }: FireRule): number {
  if (missed <= 0) return value;
  return Math.round(value) * Math.max(0, 1 - (missed / fadeDays) ** fadePower);
}

export function fireValue(studyDays: readonly string[], today: string, rule: FireRule): number {
  let value = 0;
  let last: string | undefined;
  for (const day of ordered(studyDays, today)) {
    if (last !== undefined) value = faded(value, daysBetween(last, day) - 1, rule);
    value += ((100 - value) * rule.risePercent) / 100;
    last = day;
  }
  if (last === undefined) return 0;
  return Math.round(faded(value, daysBetween(last, today) - 1, rule));
}
