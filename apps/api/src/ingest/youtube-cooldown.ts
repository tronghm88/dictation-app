/** Cool-down starts are remembered this long for the doubling rule (spec 006 research R6). */
export const COOLDOWN_MEMORY_MS = 7 * 24 * 3_600_000;

/**
 * A new YouTube cool-down for a device (spec 006 research R6): `hours × 2^k`, where `k` is the
 * number of cool-downs this device started in the last 7 days, capped at `maxDays`. Returns the
 * end and the starts to store (the last 7 days, plus this one).
 */
export function nextCooldown(
  now: Date,
  starts: readonly Date[],
  hours: number,
  maxDays: number,
): { until: Date; starts: Date[] } {
  const recent = starts.filter((s) => now.getTime() - s.getTime() < COOLDOWN_MEMORY_MS);
  const durationMs = Math.min(hours * 3_600_000 * 2 ** recent.length, maxDays * 24 * 3_600_000);
  return { until: new Date(now.getTime() + durationMs), starts: [...recent, now] };
}
