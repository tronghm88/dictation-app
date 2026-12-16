import { buildReportInput } from '../../src/reports/input-builder';
import type { ReportInput } from '../../src/reports/report-types';
import { defaults, fakeReportDb, totals } from './report-fakes';

/**
 * Spec 002 T059 (US4 scenario 3): the report input of an audio lesson holds no `audio_*` field,
 * no `sourceName`, no URL and no transcript (constitution Principle I: report input is aggregated
 * practice data only). The builder is checked by its output and by the columns it reads;
 * reports.spec.ts checks the same with a real audio lesson in the database.
 */
describe('AI report input for an audio lesson (spec 002 US4)', () => {
  const AUDIO_LESSON = '00000000-0000-7000-8000-0000000000a1';
  const YOUTUBE_LESSON = '00000000-0000-7000-8000-0000000000b1';
  const pairs = [{ expected: 'there', typed: 'their', errorType: 'spelling', count: 2 }];

  async function build(videoId: string) {
    const fake = fakeReportDb([{ totals: totals(10, 80, 0.7), types: [{ errorType: 'spelling', count: 2 }], pairs, hardest: ['s1'] }]);
    const period = { scope: 'lesson' as const, videoId, completedAt: new Date('2026-12-10T03:00:00Z'), day: '2026-12-10' };
    const input = await buildReportInput(fake.db, { userId: 'u1', timeZone: 'UTC' }, period, defaults);
    return { input: input as ReportInput, sql: fake.queries.map((q) => q.sql).join('\n') };
  }

  /** Every key at every depth. */
  const keys = (v: unknown): string[] =>
    v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (Array.isArray(v) ? keys(x) : [k, ...keys(x)])) : [];

  it('contains no audioKey, audioSha256, audioBytes or sourceName of the lesson', async () => {
    const { input, sql } = await build(AUDIO_LESSON);
    expect(keys(input).filter((k) => /audio|source|file|key|sha(?!re)/i.test(k))).toEqual([]);
    // the builder never reads the `videos` table, so no field of it can get in
    expect(sql).not.toMatch(/\bvideos\b|audio_|source_name/);
  });

  it('contains no presigned URL or any other URL', async () => {
    const { input } = await build(AUDIO_LESSON);
    expect(JSON.stringify(input)).not.toMatch(/https?:|:\/\/|www\./i);
  });

  it('contains no full transcript (only code-selected expected/typed word pairs and counts)', async () => {
    const { input, sql } = await build(AUDIO_LESSON);
    expect(sql).not.toMatch(/\.text\b|edited_text|translation/);
    expect(input.errorPairs).toEqual([{ ref: 1, ...pairs[0] }]);
    const { errorPairs: _pairs, ...rest } = input;
    expect(keys(rest)).not.toEqual(expect.arrayContaining(['expected']));
    expect(keys(rest).filter((k) => /text|title|transcript|words/i.test(k))).toEqual([]);
  });

  it('is the same shape for an audio lesson as for a YouTube lesson with the same practice data', async () => {
    expect((await build(AUDIO_LESSON)).input).toEqual((await build(YOUTUBE_LESSON)).input);
  });
});
