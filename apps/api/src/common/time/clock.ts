/**
 * The api's clock for the quota day and the worker cap day (spec 004 research R6, R7). Injected,
 * so tests can move to the next quota day without waiting; production uses the system time.
 */
export const CLOCK = Symbol('CLOCK');

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
