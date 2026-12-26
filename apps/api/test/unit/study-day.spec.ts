import { isStudyDay, studyDayWhere } from '../../src/streak/study-day';

/** Spec 010 FR-016, FR-017, research R2: one rule, applied when reading. */
const rule = { minActiveMinutes: 10, minLessons: 1 };
const day = (activeSeconds: number, lessonsCompleted = 0, qualified = false) => ({ activeSeconds, lessonsCompleted, qualified });

describe('isStudyDay', () => {
  it.each([
    ['9:59 of study', day(599), false],
    ['10:00 of study', day(600), true],
    ['a finished lesson in 6 minutes', day(360, 1), true],
    ['an old day of 12 minutes that did not count', day(720), true],
    ['nothing', day(0), false],
  ])('%s', (_name, row, expected) => {
    expect(isStudyDay(row, rule)).toBe(expected);
  });

  it('keeps a day that counted when the threshold is raised', () => {
    expect(isStudyDay(day(600, 0, true), { minActiveMinutes: 45, minLessons: 2 })).toBe(true);
  });

  it('is the same rule as a database condition', () => {
    expect(studyDayWhere(rule)).toEqual({
      OR: [{ qualified: true }, { activeSeconds: { gte: 600 } }, { lessonsCompleted: { gte: 1 } }],
    });
  });
});
