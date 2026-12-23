import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/** Spec 004 T005: the `master_library` migration (data-model §1–6). */
describe('migration master_library', () => {
  const prisma = testPrisma();

  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  it('has exactly one library account: active, library@system.invalid, unusable password', async () => {
    const rows = await prisma.user.findMany({ where: { kind: 'library' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      email: 'library@system.invalid',
      status: 'active',
      passwordHash: '!',
      libraryAccess: false,
      dailyLessonQuota: null,
    });
  });

  it('refuses a second library account (partial unique index)', async () => {
    await expect(
      prisma.user.create({
        data: { id: uuidv7(), email: 'second-library@system.invalid', passwordHash: '!', status: 'active', kind: 'library' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('gives existing users the learner defaults', async () => {
    // a raw insert without the new columns, like a row from before the migration
    const id = uuidv7();
    await prisma.$executeRaw`INSERT INTO users (id, email, password_hash) VALUES (${id}::uuid, ${'old@example.com'}, ${'x'})`;
    expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
      kind: 'learner',
      libraryAccess: false,
      dailyLessonQuota: null,
      dailyLessonQuotaUnlimited: false,
    });
  });

  it('refuses a negative daily quota', async () => {
    const { id } = await createUser();
    await expect(prisma.user.update({ where: { id }, data: { dailyLessonQuota: -1 } })).rejects.toThrow(
      /users_daily_lesson_quota_check/,
    );
    await prisma.user.update({ where: { id }, data: { dailyLessonQuota: 0 } });
  });

  it('gives existing videos origin=learner, no tags and no library fields', async () => {
    const { id: userId } = await createUser();
    const videoId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO videos (id, user_id, youtube_id, updated_at) VALUES (${videoId}::uuid, ${userId}::uuid, ${'dQw4w9WgXcQ'}, now())`;
    expect(await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
      origin: 'learner',
      tags: [],
      movedFromUserId: null,
      removedAt: null,
      categoryId: null,
      cefrLevel: null,
      levelEstimate: null,
      uploadKey: null,
    });
    const raw = await prisma.$queryRaw<Array<{ tags: string }>>`SELECT tags::text FROM videos WHERE id = ${videoId}::uuid`;
    expect(raw[0]?.tags).toBe('{}');
    await expect(prisma.$executeRaw`UPDATE videos SET tags = NULL WHERE id = ${videoId}::uuid`).rejects.toThrow(/null/i);
  });

  it('gives existing devices and jobs the new defaults', async () => {
    const { id: userId } = await createUser();
    const deviceId = uuidv7();
    await prisma.$executeRaw`
      INSERT INTO devices (id, user_id, name, token_hash) VALUES (${deviceId}::uuid, ${userId}::uuid, ${'Mac'}, ${'h'})`;
    expect(await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).toMatchObject({ servesLibrary: false });
  });

  it('adds the new enum values', async () => {
    const labels = async (type: string) =>
      (
        await prisma.$queryRaw<Array<{ label: string }>>`
          SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = ${type} ORDER BY e.enumsortorder`
      ).map((r) => r.label);
    expect(await labels('user_kind')).toEqual(['learner', 'library']);
    // later features add values after these (spec 006: admin_playlist)
    expect((await labels('lesson_origin')).slice(0, 5)).toEqual(['learner', 'admin_link', 'folder_import', 'suggestion', 'moved']);
    expect(await labels('suggestion_status')).toEqual(['pending', 'approved', 'rejected']);
    // later features add values after these (spec 005: enrich_sentences)
    expect((await labels('job_type')).slice(0, 3)).toEqual(['transcribe', 'transcribe_audio', 'estimate_level']);
    expect(await labels('audit_kind')).toEqual(
      expect.arrayContaining([
        'library_access_on',
        'library_access_off',
        'quota_set',
        'library_add_link',
        'library_move',
        'library_remove',
        'library_return',
        'library_meta_set',
        'category_add',
        'category_rename',
        'category_reorder',
        'category_remove',
        'suggestion_approve',
        'suggestion_reject',
        'level_estimate_request',
      ]),
    );
  });

  it('allows one pending suggestion per lesson', async () => {
    const { id: userId } = await createUser();
    const video = await prisma.video.create({ data: { id: uuidv7(), userId, youtubeId: 'dQw4w9WgXcQ' } });
    const suggest = (status: 'pending' | 'rejected') =>
      prisma.librarySuggestion.create({ data: { id: uuidv7(), userId, videoId: video.id, status } });
    await suggest('pending');
    await suggest('rejected');
    await expect(suggest('pending')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('creates the partial indexes', async () => {
    const rows = await prisma.$queryRaw<Array<{ indexname: string; indexdef: string }>>(
      Prisma.sql`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const def = (name: string) => rows.find((r) => r.indexname === name)?.indexdef ?? '';
    expect(def('users_one_library_account')).toMatch(/WHERE \(kind = 'library'/);
    expect(def('videos_moved_from_user_id_idx')).toMatch(/WHERE \(moved_from_user_id IS NOT NULL\)/);
    expect(def('lesson_quota_uses_user_id_day_idx')).toMatch(/WHERE \(released_at IS NULL\)/);
    expect(def('library_suggestions_one_pending_per_video')).toMatch(/WHERE \(status = 'pending'/);
    expect(def('videos_tags_idx')).toMatch(/USING gin/);
  });
});
