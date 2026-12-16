import { ActivityBudget } from '../../src/streak/activity-budget';

describe('ActivityBudget (FR-071: not more active time than really passed)', () => {
  const run = (calls: Array<[atS: number, seconds: number]>) => {
    const budget = new ActivityBudget();
    return calls.map(([at, s]) => budget.take('u', s, at * 1000));
  };

  it('accepts a client that sends what passed, also after a pause or a failed send', () => {
    expect(run([[60, 60], [120, 60], [420, 120], [420, 120], [420, 60]])).toEqual([60, 60, 120, 120, 60]);
  });

  it('gives a new learner one call at most, then only the time that passed', () => {
    expect(run([[0, 120], [0, 120], [1, 120], [61, 60], [61, 60]])).toEqual([120, 0, 1, 60, 0]);
  });

  it('two tabs together get no more than the real time', () => {
    const calls = Array.from({ length: 60 }, (_, i) => [[(i + 1) * 60, 60], [(i + 1) * 60, 60]] as Array<[number, number]>).flat();
    const total = run(calls).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(3600 + 120);
  });

  it('does not save up more than ten minutes while nothing is sent', () => {
    const got = run([[0, 120], ...Array.from({ length: 10 }, (): [number, number] => [86_400, 120])]);
    expect(got.slice(1).reduce((a, b) => a + b, 0)).toBe(600);
  });

  it('keeps learners apart, ignores a clock that goes back, and can give seconds back', () => {
    const budget = new ActivityBudget();
    expect(budget.take('a', 120, 10_000)).toBe(120);
    expect(budget.take('b', 120, 10_000)).toBe(120);
    expect(budget.take('a', 10, 5_000)).toBe(0);
    budget.giveBack('a', 120);
    expect(budget.take('a', 120, 10_000)).toBe(120);
  });
});
