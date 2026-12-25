import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { createUser, disconnectTestPrisma, libraryAccountIdForTest, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T007: the `moderator_lesson_editor` migration (data-model §1–§8): defaults, the
 * `segment_reports` backfill, the partial unique index on active sentences and the CHECK that
 * keeps the library account from being a moderator. Since fast 20261225-074000 the flag is
 * `users.role`, so the checks below read the column that replaced it.
 */
describe('migration moderator_lesson_editor', () => {
  const prisma = testPrisma();
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const folder = readdirSync(dir).find((name) => name.endsWith('_moderator_lesson_editor'));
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

  it('exists after the learner_name migration', () => {
    expect(folder).toBeDefined();
    expect(folder! > '20261219120000_learner_name').toBe(true);
  });

  it('backfills video_id and the sentence snapshot of existing reports, then makes them required', async () => {
    const { id: userId } = await createUser();
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    const [first, second] = segmentIds;
    await prisma.$executeRaw`UPDATE segments SET edited_text = ${'Corrected text.'} WHERE id = ${second}::uuid`;

    // rows as they were before the migration: no video id, no snapshot (on_library comes from
    // the later report_on_library migration)
    await prisma.$executeRawUnsafe(`
      ALTER TABLE segment_reports ALTER COLUMN video_id DROP NOT NULL,
        ALTER COLUMN snapshot_text DROP NOT NULL,
        ALTER COLUMN snapshot_start DROP NOT NULL,
        ALTER COLUMN snapshot_end DROP NOT NULL`);
    const r1 = uuidv7();
    const r2 = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO segment_reports (id, user_id, segment_id, kind, on_library)
      VALUES (${r1}::uuid, ${userId}::uuid, ${first}::uuid, 'wrong_answer', false),
             (${r2}::uuid, ${userId}::uuid, ${second}::uuid, 'wrong_proper_noun', false)`;
    await backfill();

    const rows = await prisma.$queryRaw<
      Array<{ id: string; video_id: string; status: string; snapshot_text: string; snapshot_start: number; snapshot_end: number }>
    >`SELECT id, video_id, status::text, snapshot_text, snapshot_start, snapshot_end FROM segment_reports ORDER BY snapshot_start`;
    const segs = await prisma.segment.findMany({ where: { id: { in: [first!, second!] } }, orderBy: { idx: 'asc' } });
    expect(rows).toEqual([
      {
        id: r1,
        video_id: videoId,
        status: 'open',
        snapshot_text: segs[0]!.text,
        snapshot_start: expect.closeTo(segs[0]!.start, 5),
        snapshot_end: expect.closeTo(segs[0]!.end, 5),
      },
      {
        id: r2,
        video_id: videoId,
        status: 'open',
        snapshot_text: 'Corrected text.',
        snapshot_start: expect.closeTo(segs[1]!.start, 5),
        snapshot_end: expect.closeTo(segs[1]!.end, 5),
      },
    ]);
    const nullable = await prisma.$queryRaw<Array<{ column_name: string; is_nullable: string }>>`
      SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_name = 'segment_reports' AND column_name IN ('video_id', 'snapshot_text', 'snapshot_start', 'snapshot_end')
      ORDER BY column_name`;
    expect(nullable.map((c) => c.is_nullable)).toEqual(['NO', 'NO', 'NO', 'NO']);
  });

  it('allows a retired and an active sentence with the same idx, but not two active ones', async () => {
    const { id: userId } = await createUser();
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    const insert = (idx: number, retired: boolean) =>
      prisma.$executeRaw`
        INSERT INTO segments (id, video_id, idx, start, "end", text, word_from, word_to, speech_rate, retired_at)
        VALUES (${uuidv7()}::uuid, ${videoId}::uuid, ${idx}, 0.5, 1.8, ${'I am 20.'}, 0, 2, 2.3,
                ${retired ? new Date() : null}::timestamptz)`;

    // idx 0 is active already: a second active row is refused
    await expect(insert(0, false)).rejects.toThrow(/23505.*\(video_id, idx\).*already exists/);
    // a retired copy with the same idx is allowed, also twice
    await insert(0, true);
    await insert(0, true);
    // retiring the active row frees the idx
    await prisma.$executeRaw`UPDATE segments SET retired_at = now() WHERE id = ${segmentIds[0]}::uuid`;
    await insert(0, false);
    expect(await prisma.segment.count({ where: { videoId, idx: 0 } })).toBe(4);
  });

  it('gives existing rows the new defaults', async () => {
    const { id: userId } = await createUser();
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    await prisma.$executeRaw`
      INSERT INTO lesson_progress (user_id, video_id, current_segment_idx, updated_at)
      VALUES (${userId}::uuid, ${videoId}::uuid, 3, now())`;

    const [user] = await prisma.$queryRaw<Array<{ role: string }>>`SELECT role::text FROM users WHERE id = ${userId}::uuid`;
    expect(user).toEqual({ role: 'learner' });
    const [video] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT timeline_version, timeline_saved_at, timeline_saved_by_admin_id, timeline_saved_by_user_id, info_updated_at
      FROM videos WHERE id = ${videoId}::uuid`;
    expect(video).toEqual({
      timeline_version: 0,
      timeline_saved_at: null,
      timeline_saved_by_admin_id: null,
      timeline_saved_by_user_id: null,
      info_updated_at: null,
    });
    const [segment] = await prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT retired_at, timeline_version, words, enrich_pending FROM segments WHERE id = ${segmentIds[0]}::uuid`;
    expect(segment).toEqual({ retired_at: null, timeline_version: 0, words: null, enrich_pending: false });
    const [progress] = await prisma.$queryRaw<Array<{ timeline_version: number }>>`
      SELECT timeline_version FROM lesson_progress WHERE user_id = ${userId}::uuid AND video_id = ${videoId}::uuid`;
    expect(progress).toEqual({ timeline_version: 0 });
  });

  it('refuses a moderator library account (CHECK) and allows a moderator learner', async () => {
    const libraryId = await libraryAccountIdForTest(prisma);
    await expect(prisma.$executeRaw`UPDATE users SET role = 'moderator' WHERE id = ${libraryId}::uuid`).rejects.toThrow(
      /users_role_learner_check/,
    );
    const { id } = await createUser();
    await prisma.$executeRaw`UPDATE users SET role = 'moderator' WHERE id = ${id}::uuid`;
    const [row] = await prisma.$queryRaw<Array<{ role: string }>>`SELECT role::text FROM users WHERE id = ${id}::uuid`;
    expect(row).toEqual({ role: 'moderator' });
  });

  it('keeps one timeline version per lesson and number, and deletes versions with the lesson', async () => {
    const { id: userId } = await createUser();
    const { videoId } = await seedFixtureLesson(prisma, userId);
    const insert = (version: number) =>
      prisma.$executeRaw`
        INSERT INTO timeline_versions (id, video_id, version, summary, sentences_before, sentences_after, snapshot)
        VALUES (${uuidv7()}::uuid, ${videoId}::uuid, ${version}, '{}'::jsonb, 10, 10, '[]'::jsonb)`;
    await insert(0);
    await insert(1);
    await expect(insert(1)).rejects.toThrow(/23505.*\(video_id, version\).*already exists/);
    await prisma.$executeRaw`DELETE FROM videos WHERE id = ${videoId}::uuid`;
    const [count] = await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM timeline_versions`;
    expect(count?.n).toBe(0);
  });

  it('adds the audit kinds, the actor column, the report status and the enrich_sentences job type', async () => {
    const values = async (type: string) =>
      (
        await prisma.$queryRawUnsafe<Array<{ v: string }>>(`SELECT unnest(enum_range(NULL::"${type}"))::text AS v`)
      ).map((r) => r.v);
    expect(await values('audit_kind')).toEqual(
      expect.arrayContaining([
        'moderator_on',
        'moderator_off',
        'lesson_info_set',
        'timeline_save',
        'timeline_restore',
        'report_status_set',
      ]),
    );
    expect(await values('segment_report_status')).toEqual(['open', 'resolved', 'dismissed']);
    expect(await values('job_type')).toContain('enrich_sentences');
    const [col] = await prisma.$queryRaw<Array<{ data_type: string }>>`
      SELECT data_type FROM information_schema.columns WHERE table_name = 'audit_events' AND column_name = 'actor_user_id'`;
    expect(col).toEqual({ data_type: 'uuid' });
  });

  it('has the list indexes of data-model §1, §3 and §5', async () => {
    const rows = await prisma.$queryRaw<Array<{ indexname: string; indexdef: string }>>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename IN ('users', 'segments', 'segment_reports') ORDER BY indexname`;
    const def = (name: string) => rows.find((r) => r.indexname === name)?.indexdef ?? '';
    expect(def('users_role_idx')).toMatch(/WHERE \(role <> 'learner'::user_role\)/);
    expect(def('segments_video_id_idx_active_key')).toMatch(/UNIQUE.*\(video_id, idx\) WHERE \(retired_at IS NULL\)/);
    expect(def('segments_enrich_pending_idx')).toMatch(/WHERE \(enrich_pending AND \(retired_at IS NULL\)\)/);
    expect(def('segment_reports_video_id_status_created_at_idx')).toMatch(/\(video_id, status, created_at DESC\)/);
    expect(rows.map((r) => r.indexname)).not.toContain('segments_video_id_idx_key');
  });
});
