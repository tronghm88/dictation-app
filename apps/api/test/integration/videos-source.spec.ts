import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/** Spec 002 T006: the `audio_lessons` migration (data-model §1). */
describe('videos.source and the audio columns (migration audio_lessons)', () => {
  const prisma = testPrisma();
  let userId: string;
  const sha = (c: string) => c.repeat(64);

  beforeEach(async () => {
    await truncateAll();
    userId = (await createUser()).id;
  });

  afterAll(async () => {
    await disconnectTestPrisma();
  });

  /** Raw insert, like a row written before the migration (no source column given). */
  const insertRaw = (cols: Prisma.Sql, values: Prisma.Sql) =>
    prisma.$executeRaw`INSERT INTO videos (id, user_id, updated_at, ${cols}) VALUES (${uuidv7()}::uuid, ${userId}::uuid, now(), ${values})`;

  it('reads an existing YouTube row as source=youtube with no audio columns', async () => {
    await insertRaw(Prisma.sql`youtube_id`, Prisma.sql`${'dQw4w9WgXcQ'}`);
    const row = await prisma.video.findFirstOrThrow({ where: { userId } });
    expect(row).toMatchObject({ source: 'youtube', youtubeId: 'dQw4w9WgXcQ', audioSha256: null, audioKey: null });
  });

  it('refuses an audio row without audio_sha256 (check constraint)', async () => {
    await expect(
      insertRaw(Prisma.sql`source, audio_key`, Prisma.sql`'audio'::lesson_source, ${'audio/x.m4a'}`),
    ).rejects.toThrow(/videos_source_columns_check/);
  });

  it('refuses mixed rows: a YouTube row with audio columns, an audio row with a youtube_id', async () => {
    await expect(
      insertRaw(Prisma.sql`youtube_id, audio_sha256, audio_key`, Prisma.sql`${'dQw4w9WgXcQ'}, ${sha('a')}, ${'audio/x.m4a'}`),
    ).rejects.toThrow(/videos_source_columns_check/);
    await expect(
      insertRaw(
        Prisma.sql`source, youtube_id, audio_sha256, audio_key`,
        Prisma.sql`'audio'::lesson_source, ${'dQw4w9WgXcQ'}, ${sha('a')}, ${'audio/x.m4a'}`,
      ),
    ).rejects.toThrow(/videos_source_columns_check/);
    await expect(insertRaw(Prisma.sql`title`, Prisma.sql`${'no source id'}`)).rejects.toThrow(/videos_source_columns_check/);
  });

  it('refuses two audio rows with the same (user_id, audio_sha256)', async () => {
    const audio = (key: string) => ({
      id: uuidv7(),
      userId,
      source: 'audio' as const,
      audioSha256: sha('b'),
      audioKey: key,
      status: 'ready' as const,
    });
    await prisma.video.create({ data: audio('audio/one.m4a') });
    await expect(prisma.video.create({ data: audio('audio/two.m4a') })).rejects.toMatchObject({ code: 'P2002' });
    // another user may have the same content
    const other = await createUser('other@example.com');
    await prisma.video.create({ data: { ...audio('audio/three.m4a'), userId: other.id } });
  });

  it('a learner upload may wait without audio_key while upload_key is set (migration learner_audio_upload)', async () => {
    const row = (c: string, data: { status: 'queued' | 'processing' | 'ready' | 'failed'; uploadKey?: string }) =>
      prisma.video.create({ data: { id: uuidv7(), userId, source: 'audio', audioSha256: sha(c), ...data } });
    await row('1', { status: 'queued', uploadKey: 'uploads/u/1' });
    await row('2', { status: 'processing', uploadKey: 'uploads/u/2' });
    await row('3', { status: 'failed' }); // failed for good: the original was deleted
    await expect(row('4', { status: 'ready', uploadKey: 'uploads/u/4' })).rejects.toThrow(/videos_source_columns_check/);
    await expect(row('5', { status: 'queued' })).rejects.toThrow(/videos_source_columns_check/);
  });

  it('allows several audio rows (null youtube_id) for one user', async () => {
    for (const c of ['c', 'd', 'e']) {
      await prisma.video.create({
        data: { id: uuidv7(), userId, source: 'audio', audioSha256: sha(c), audioKey: `audio/${c}.m4a`, status: 'ready' },
      });
    }
    expect(await prisma.video.count({ where: { userId, source: 'audio', youtubeId: null } })).toBe(3);
  });
});
