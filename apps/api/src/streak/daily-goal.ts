/**
 * The learner's daily goal (spec 010 FR-025, FR-026, research R9): `users.settings.dailyGoalMinutes`.
 * It only drives a progress bar; study days and the fire never read it.
 */
export interface DailyGoalRule {
  goalMinutes: readonly number[];
  defaultGoalMinutes: number;
}

/** A stored value that is not (or no longer) a choice reads as the default. */
export function dailyGoalOf(settings: unknown, { goalMinutes, defaultGoalMinutes }: DailyGoalRule): number {
  const stored = (settings as { dailyGoalMinutes?: unknown } | null)?.dailyGoalMinutes;
  return typeof stored === 'number' && goalMinutes.includes(stored) ? stored : defaultGoalMinutes;
}
