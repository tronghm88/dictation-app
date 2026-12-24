import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { runQuizExport } from '../../src/scripts/quiz-export';
import { createUser, disconnectTestPrisma, libraryAccountIdForTest, testPrisma, truncateAll } from './setup';

/** Spec 007 T030: export of chosen lessons for the quality check. Test data only. */
describe('quiz:export', () => {
  const prisma = testPrisma();
  let dir: string;
  let out: string;
  let libraryId: string;
  let files = 0;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'quiz-export-'));
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    libraryId = await libraryAccountIdForTest();
    out = path.join(dir, `lessons-${++files}.json`);
  });

  async function lesson(userId: string, youtubeId: string, data: Record<string, unknown> = {}) {
    const seeded = await seedFixtureLesson(prisma, userId, youtubeId);
    await prisma.video.update({ where: { id: seeded.videoId }, data });
    return seeded;
  }
  const read = () => JSON.parse(readFileSync(out, 'utf8')) as { lessons: Array<Record<string, unknown>> };

  it('writes id, level, duration and active sentences of ready library lessons; prints counts only', async () => {
    const estimate = { level: 'B2', confidence: 'low', reasons: ['x'], hardWords: [] };
    const first = await lesson(libraryId, 'library0001', {
      createdAt: new Date('2026-01-01'),
      durationS: 61,
      cefrLevel: 'A2',
      levelEstimate: estimate,
    });
    await prisma.segment.update({ where: { id: first.segmentIds[0]! }, data: { editedText: 'A corrected sentence.' } });
    await prisma.segment.update({ where: { id: first.segmentIds[1]! }, data: { retiredAt: new Date() } });
    const second = await lesson(libraryId, 'library0002', { createdAt: new Date('2026-01-02'), durationS: null });
    await lesson(libraryId, 'libremoved1', { removedAt: new Date() });
    await lesson(libraryId, 'libqueued01', { status: 'queued' });
    const learner = await createUser('learner@example.com');
    await lesson(learner.id, 'learnerown1');

    const printed = await runQuizExport(['--out', out], prisma);

    expect(printed).toBe('lessons 2, sentences 19');
    const active = FIXTURE_SEGMENTS.filter((s) => s.idx !== 1);
    expect(read().lessons).toEqual([
      {
        id: first.videoId,
        level: 'A2',
        durationS: 61,
        sentences: active.map((s) => ({
          idx: s.idx,
          start: s.start,
          end: s.end,
          text: s.idx === 0 ? 'A corrected sentence.' : s.text,
        })),
      },
      expect.objectContaining({ id: second.videoId, level: null, durationS: FIXTURE_SEGMENTS.at(-1)!.end }),
    ]);
    // readable by the operator only
    expect(statSync(out).mode & 0o777).toBe(0o600);
    // never overwrites a file
    await expect(runQuizExport(['--out', out], prisma)).rejects.toThrow(/exists/);
  });

  it('--id and --limit choose lessons; an id outside the scope writes nothing', async () => {
    const a = await lesson(libraryId, 'library0001', { createdAt: new Date('2026-01-01') });
    const b = await lesson(libraryId, 'library0002', { createdAt: new Date('2026-01-02') });
    const learner = await createUser('learner@example.com');
    const own = await lesson(learner.id, 'learnerown1');

    await runQuizExport(['--out', out, '--id', b.videoId], prisma);
    expect(read().lessons.map((l) => l.id)).toEqual([b.videoId]);

    out = path.join(dir, 'limit.json');
    await runQuizExport(['--out', out, '--limit', '1'], prisma);
    expect(read().lessons.map((l) => l.id)).toEqual([a.videoId]);

    out = path.join(dir, 'foreign.json');
    await expect(runQuizExport(['--out', out, '--id', own.videoId], prisma)).rejects.toThrow(/1 lesson id/);
    expect(() => statSync(out)).toThrow();
  });

  it('never exports a learner lesson: there is no way to choose an account', async () => {
    const learner = await createUser('learner@example.com');
    await lesson(learner.id, 'learnerown1');

    await expect(runQuizExport(['--out', out, '--user', 'learner@example.com'], prisma)).rejects.toThrow(
      /Unknown argument --user/,
    );
    expect(() => statSync(out)).toThrow();
    expect(await runQuizExport(['--out', out], prisma)).toBe('lessons 0, sentences 0');
  });
});
