import { buildReportInput } from '../../src/reports/input-builder';
import { defaults, fakeReportDb, totals } from './report-fakes';

const USER = '00000000-0000-7000-8000-000000000001';
const VIDEO = '00000000-0000-7000-8000-000000000002';
const OLDER = '00000000-0000-7000-8000-000000000003';
const learner = { userId: USER, timeZone: 'Asia/Ho_Chi_Minh' };

/** Spec 001 T109: what a report is computed from (FR-065, FR-065a). */
describe('buildReportInput', () => {
  it('counts the study days of the period with the study-day rule (spec 010 FR-023)', async () => {
    const { db, calls } = fakeReportDb([{ totals: totals(1, 50, 0.5) }, { totals: totals(0, null, null) }], { qualifiedDays: 2 });
    await buildReportInput(db, learner, { scope: 'week', start: '2026-12-07' }, defaults);
    expect(calls.find((c) => c.method === 'dailyActivity.count')?.args).toEqual({
      where: {
        userId: USER,
        date: { gte: new Date('2026-12-07T00:00:00Z'), lte: new Date('2026-12-13T00:00:00Z') },
        OR: [{ qualified: true }, { activeSeconds: { gte: 600 } }, { lessonsCompleted: { gte: 1 } }],
      },
    });
  });

  it('numbers the repeated pairs, keeps hard sentences as ids and compares with the week before', async () => {
    const pairs = [
      { expected: 'there', typed: 'their', errorType: 'spelling', count: 5 },
      { expected: 'a lot', typed: 'alot', errorType: 'word_boundary', count: 2 },
    ];
    const { db, queries, calls } = fakeReportDb(
      [
        { totals: totals(12, 81.25, 0.71239), types: [{ errorType: 'spelling', count: 7 }], pairs, hardest: ['s1', 's2'] },
        { totals: totals(4, 60, 0.5), types: [{ errorType: 'extra', count: 3 }], pairs, hardest: ['s9'] },
      ],
      { qualifiedDays: 3 },
    );
    const input = await buildReportInput(db, learner, { scope: 'week', start: '2026-12-07' }, defaults);
    expect(input).toEqual({
      version: 1,
      scope: 'week',
      periodStart: '2026-12-07',
      periodEnd: '2026-12-13',
      current: {
        sentences: 12,
        completed: 12,
        skipped: 0,
        revealed: 0,
        avgScore: 81.3,
        avgFirstSubmitAccuracy: 0.7124,
        errorTotal: 7,
        unclassified: 0,
        errorTypes: [{ errorType: 'spelling', count: 7, share: 1 }],
        speech: { normal: { sentences: 12, accuracy: 0.7124 }, fast: { sentences: 0, accuracy: null } },
      },
      previous: { sentences: 4, avgScore: 60, avgFirstSubmitAccuracy: 0.5, errorTotal: 3 },
      qualifiedDays: 3,
      errorPairs: [
        { ref: 1, ...pairs[0] },
        { ref: 2, ...pairs[1] },
      ],
      hardestSegmentIds: ['s1', 's2'],
    });
    // local weeks: Monday 00:00 in Asia/Ho_Chi_Minh is 17:00Z the day before
    const dates = (i: number) => queries[i]!.values.filter((v): v is Date => v instanceof Date).map((d) => d.toISOString());
    expect(dates(0)).toEqual(['2026-12-06T17:00:00.000Z', '2026-12-13T17:00:00.000Z']);
    expect(dates(4)).toEqual(['2026-11-29T17:00:00.000Z', '2026-12-06T17:00:00.000Z']);
    expect(calls).toEqual([
      {
        method: 'dailyActivity.count',
        args: {
          where: {
            userId: USER,
            date: { gte: new Date('2026-12-07'), lte: new Date('2026-12-13') },
            OR: [{ qualified: true }, { activeSeconds: { gte: 600 } }, { lessonsCompleted: { gte: 1 } }],
          },
        },
      },
    ]);
  });

  it('covers the whole calendar month, compared with the month before', async () => {
    const { db, queries } = fakeReportDb([{ totals: totals(1) }, { totals: totals(0) }]);
    const input = await buildReportInput(db, { ...learner, timeZone: 'UTC' }, { scope: 'month', start: '2028-02-01' }, defaults);
    expect(input).toMatchObject({ periodStart: '2028-02-01', periodEnd: '2028-02-29', previous: null });
    expect(queries[4]!.values).toContainEqual(new Date('2028-01-01T00:00:00Z'));
  });

  it('uses all practice of the lesson up to its completion, compared with the lesson completed before', async () => {
    const completedAt = new Date('2026-12-10T03:00:00.000Z');
    const before = new Date('2026-12-01T03:00:00.000Z');
    const { db, queries, calls } = fakeReportDb([{ totals: totals(10, 90, 0.9) }, { totals: totals(5, 70, 0.8) }], {
      previousLesson: { videoId: OLDER, completedAt: before },
    });
    const input = await buildReportInput(db, learner, { scope: 'lesson', videoId: VIDEO, completedAt, day: '2026-12-10' }, defaults);
    expect(input).toMatchObject({
      scope: 'lesson',
      periodStart: '2026-12-10',
      periodEnd: '2026-12-10',
      previous: { sentences: 5 },
      qualifiedDays: null,
    });
    expect(queries[0]!.values).toEqual(expect.arrayContaining([USER, VIDEO, new Date('2026-12-10T03:00:00.001Z')]));
    expect(queries[4]!.values).toEqual(expect.arrayContaining([USER, OLDER, new Date('2026-12-01T03:00:00.001Z')]));
    expect(calls[0]!.args).toMatchObject({ where: { userId: USER, completedAt: { lt: completedAt } } });
  });

  it('has no previous values for the first lesson', async () => {
    const { db } = fakeReportDb([{ totals: totals(10) }]);
    const period = { scope: 'lesson' as const, videoId: VIDEO, completedAt: new Date(), day: '2026-12-10' };
    expect(await buildReportInput(db, learner, period, defaults)).toMatchObject({ previous: null });
  });

  it('returns null for a period without practice', async () => {
    const { db } = fakeReportDb([{ totals: totals(0) }]);
    expect(await buildReportInput(db, learner, { scope: 'week', start: '2026-12-07' }, defaults)).toBeNull();
  });
});
