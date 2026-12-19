import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { createUser, disconnectTestPrisma, libraryAccountIdForTest, testPrisma, truncateAll } from './setup';

/**
 * Security review 005 M1: the `report_on_library` migration adds `segment_reports.on_library`
 * (data-model §5) and backfills it, so reports a learner made on their own lesson never reach
 * moderators after the lesson is moved to the library.
 */
describe('migration report_on_library', () => {
  const prisma = testPrisma();
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const folder = readdirSync(dir).find((name) => name.endsWith('_report_on_library'));
  const sql = folder ? readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8') : '';

  /** Runs the backfill section of the migration again (between its two markers). */
  const backfill = async () => {
    const part = sql.slice(sql.indexOf('-- Backfill'), sql.indexOf('-- End backfill'));
    for (const statement of part.split(/;\s*\n/)) {
      if (statement.replace(/--.*$/gm, '').trim()) await prisma.$executeRawUnsafe(statement);
    }
  };

  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  it('exists after the moderator_lesson_editor migration', () => {
    expect(folder).toBeDefined();
    expect(folder! > '20261219130000_moderator_lesson_editor').toBe(true);
    expect(sql).toContain('-- Backfill');
    expect(sql).toContain('-- End backfill');
  });

  it('backfills true only for library lessons, and false for the reports of the learner a lesson was moved from', async () => {
    const libraryId = await libraryAccountIdForTest(prisma);
    const owner = await createUser('owner@example.com');
    const other = await createUser('other@example.com');

    // a library lesson added by the admin
    const lib = await seedFixtureLesson(prisma, libraryId, 'libLesson01');
    await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link' } });
    // a lesson moved from `owner` (before or after release 005: same rows)
    const moved = await seedFixtureLesson(prisma, libraryId, 'movedLess01');
    await prisma.video.update({
      where: { id: moved.videoId },
      data: { origin: 'moved', movedFromUserId: owner.id },
    });
    // a moved lesson whose learner no longer exists (moved_from_user_id set to NULL)
    const orphan = await seedFixtureLesson(prisma, libraryId, 'orphanLes01');
    await prisma.video.update({ where: { id: orphan.videoId }, data: { origin: 'moved', movedFromUserId: null } });
    // a learner's own lesson (also one returned from the library)
    const own = await seedFixtureLesson(prisma, owner.id, 'ownLesson01');
    // a removed library lesson
    const removed = await seedFixtureLesson(prisma, libraryId, 'removedLe01');
    await prisma.video.update({ where: { id: removed.videoId }, data: { origin: 'admin_link', removedAt: new Date() } });

    // rows as they were before the migration: no on_library value
    await prisma.$executeRawUnsafe('ALTER TABLE segment_reports ALTER COLUMN on_library DROP NOT NULL');
    const rows: Array<[string, string, string, string, boolean]> = [];
    const insert = async (userId: string, videoId: string, segmentId: string, expected: boolean) => {
      const id = uuidv7();
      await prisma.$executeRaw`
        INSERT INTO segment_reports (id, user_id, segment_id, kind, video_id, snapshot_text, snapshot_start, snapshot_end, on_library)
        VALUES (${id}::uuid, ${userId}::uuid, ${segmentId}::uuid, 'wrong_answer', ${videoId}::uuid, 'x', 0, 1, NULL)`;
      rows.push([id, userId, videoId, segmentId, expected]);
    };
    await insert(other.id, lib.videoId, lib.segmentIds[0]!, true);
    await insert(owner.id, lib.videoId, lib.segmentIds[1]!, true);
    await insert(owner.id, moved.videoId, moved.segmentIds[0]!, false); // made on their own lesson
    await insert(other.id, moved.videoId, moved.segmentIds[1]!, true); // only possible after the move
    await insert(other.id, orphan.videoId, orphan.segmentIds[0]!, true);
    await insert(owner.id, own.videoId, own.segmentIds[0]!, false);
    await insert(other.id, removed.videoId, removed.segmentIds[0]!, true);

    await backfill();

    const after = await prisma.$queryRaw<Array<{ id: string; on_library: boolean }>>`
      SELECT id::text, on_library FROM segment_reports`;
    const byId = new Map(after.map((r) => [r.id, r.on_library]));
    expect(rows.map(([id, , , , expected]) => [id, byId.get(id)])).toEqual(
      rows.map(([id, , , , expected]) => [id, expected]),
    );
    const [col] = await prisma.$queryRaw<Array<{ is_nullable: string; column_default: string | null; data_type: string }>>`
      SELECT is_nullable, column_default, data_type FROM information_schema.columns
      WHERE table_name = 'segment_reports' AND column_name = 'on_library'`;
    expect(col).toEqual({ is_nullable: 'NO', column_default: null, data_type: 'boolean' });
  });
});
