/**
 * Times are compared to the millisecond (research R3: "same start and end, to the millisecond"),
 * so float noise from ±0.1 s steps never creates a problem, a flag or a change.
 */

/** Whole milliseconds of a time in seconds. */
export const ms = (s: number): number => Math.round(s * 1000);

/** A time in seconds rounded to the millisecond. */
export const roundMs = (s: number): number => ms(s) / 1000;
