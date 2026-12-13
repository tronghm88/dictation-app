import type { Cefr } from '@prisma/client';
import { type EvalEstimate, evaluateLevels, formatReport } from '../../src/scripts/level-eval';

/** Spec 004 T074: the maths of `npm run level:eval` (SC-011, SC-012). */
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 13, 10, minute));
const est = (level: Cefr, minute: number, promptVersion = 'level-v1', model = 'model-a'): EvalEstimate => ({
  level,
  promptVersion,
  model,
  createdAt: at(minute),
});

describe('level:eval maths', () => {
  it('exact and within-one rates use the latest estimate against the confirmed level', () => {
    const report = evaluateLevels([
      { confirmed: 'B1', estimates: [est('A1', 1), est('B1', 2)] }, // latest B1: exact
      { confirmed: 'B1', estimates: [est('B2', 1)] }, // within one
      { confirmed: 'A2', estimates: [est('C1', 1)] }, // off by three
      { confirmed: 'C2', estimates: [] }, // no estimate: not checked
      { confirmed: null, estimates: [est('B1', 1)] }, // no confirmed level: not checked
    ]);
    expect(report).toMatchObject({ checked: 3, exact: 1, withinOne: 2 });
    expect(formatReport(report)[0]).toBe('checked 3, exact 33%, within one level 67%');
  });

  it('the latest estimate is chosen by time, not by list order', () => {
    const report = evaluateLevels([{ confirmed: 'B1', estimates: [est('B1', 5), est('C2', 1)] }]);
    expect(report).toMatchObject({ checked: 1, exact: 1, withinOne: 1 });
  });

  it('repeat agreement compares the last two estimates of the same prompt version and model only', () => {
    const report = evaluateLevels([
      { confirmed: null, estimates: [est('B1', 1), est('B1', 2)] }, // agree
      { confirmed: 'B1', estimates: [est('B1', 1), est('B2', 2)] }, // disagree
      { confirmed: null, estimates: [est('A1', 1, 'level-v0'), est('B1', 2)] }, // other prompt: no pair
      { confirmed: null, estimates: [est('B1', 1, 'level-v1', 'model-b'), est('B1', 2)] }, // other model: no pair
      { confirmed: null, estimates: [est('C1', 1), est('A1', 2, 'level-v0'), est('C1', 3)] }, // same prompt pair: agree
    ]);
    expect(report).toMatchObject({ repeatLessons: 3, repeatAgree: 2 });
    expect(formatReport(report)[1]).toBe('repeat agreement 67% (3 lessons)');
  });

  it('prints n/a without data, and counts and rates only (no titles or ids)', () => {
    const empty = formatReport(evaluateLevels([]));
    expect(empty).toEqual(['checked 0, exact n/a, within one level n/a', 'repeat agreement n/a (0 lessons)']);
    const lines = formatReport(evaluateLevels([{ confirmed: 'B1', estimates: [est('B1', 1), est('B1', 2)] }])).join('\n');
    expect(lines).toMatch(/^checked 1, exact 100%, within one level 100%\nrepeat agreement 100% \(1 lessons\)$/);
    expect(lines).not.toMatch(/level-v1|model-a|[0-9a-f]{8}-/);
  });
});
