import type { INestApplication } from '@nestjs/common';
import { deleteSentence, type Sentence, split } from '@dictation/timeline';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  asInput,
  auth,
  type EditorSentenceDto,
  getLesson as getEditorLesson,
  moderator,
  saveTimeline,
  type SentenceIn,
  seedLibraryLesson,
} from './editor-fixture';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T064 (US6, FR-029 to FR-032, research R8, data-model §3a): learners after a timeline
 * save. The save never writes `lesson_progress`; each learner's position is mapped lazily when
 * they open the lesson (scoped by their `user_id`), and stale clients get `409 lesson_updated`.
 */
describe('learners after a timeline save (spec 005 US6)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  async function learner(email: string) {
    const me = await loginAs(app, email);
    await prisma.user.update({ where: { id: me.userId }, data: { libraryAccess: true } });
    return me;
  }

  async function setup() {
    const mod = await moderator(app, prisma);
    const lesson = await seedLibraryLesson(prisma);
    const a = await learner('anna@example.com');
    const b = await learner('ben@example.com');
    return { mod, lesson, a, b };
  }

  const lessonOf = (token: string, videoId: string) =>
    http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth(token));
  const putProgress = (token: string, videoId: string, body: object) =>
    http().put(`/api/progress/${videoId}`).set('Authorization', auth(token)).send(body);
  const progressRow = (userId: string, videoId: string) =>
    prisma.lessonProgress.findUniqueOrThrow({ where: { userId_videoId: { userId, videoId } } });

  /** Saves `edit(current sentences)` as the moderator; returns the new version. */
  async function save(token: string, videoId: string, edit: (s: Sentence[]) => Sentence[]): Promise<number> {
    const loaded = await getEditorLesson(app, token, videoId);
    const sentences = asInput(loaded.body.timeline.sentences as EditorSentenceDto[]);
    const res = await saveTimeline(app, token, videoId, {
      baseVersion: loaded.body.timeline.version,
      sentences: edit(sentences as Sentence[]) as SentenceIn[],
    });
    expect(res.status).toBe(200);
    return res.body.version as number;
  }

  /** A finished attempt of a learner on `segmentId`, written directly (with its day of activity). */
  async function completed(userId: string, videoId: string, segmentId: string): Promise<void> {
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    await prisma.segmentAttempt.create({
      data: { id: uuidv7(), sessionId, segmentId, status: 'completed', score: 90, firstSubmitAccuracy: 1, endedAt: new Date() },
    });
  }

  it('the save does not write lesson_progress; each learner is remapped on their next GET lesson, only them', async () => {
    const { mod, lesson, a, b } = await setup();
    const ids = lesson.segmentIds;
    for (const i of [0, 1, 2, 3, 4, 5, 6]) await completed(a.userId, lesson.videoId, ids[i]!);
    await prisma.dailyActivity.create({ data: { userId: a.userId, date: new Date('2026-12-18'), sentencesDone: 7, activeSeconds: 600 } });
    await prisma.notebookEntry.create({ data: { id: uuidv7(), userId: a.userId, segmentId: ids[1]!, text: 'Whitman' } });
    for (const t of [a.accessToken, b.accessToken]) {
      expect((await putProgress(t, lesson.videoId, { currentSegmentIdx: 7, timelineVersion: 0 })).status).toBe(204);
    }
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 7, timelineVersion: 0 });
    const history = async () => ({
      attempts: await prisma.segmentAttempt.findMany({ orderBy: { id: 'asc' } }),
      days: await prisma.dailyActivity.findMany(),
      notebook: await prisma.notebookEntry.findMany(),
      completions: await prisma.lessonCompletion.findMany(),
    });
    const before = await history();

    // split sentence 1, delete sentences 3 and 5: old sentence 7 is now number 6
    const version = await save(mod.accessToken, lesson.videoId, (s) =>
      deleteSentence(deleteSentence(split(s, 1, 1), 4), 5),
    );
    expect(version).toBe(1);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 7, timelineVersion: 0 });
    expect(await progressRow(b.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 7, timelineVersion: 0 });

    const res = await lessonOf(a.accessToken, lesson.videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos/{id}/lesson');
    expect(res.body.timelineVersion).toBe(1);
    expect(res.body.progress.currentSegmentIdx).toBe(6);
    const segments = res.body.segments as Array<{ id: string; idx: number }>;
    expect(segments[6]!.id).toBe(ids[7]); // the same spoken sentence
    // unchanged sentences stay completed; the split parts are new and not completed
    const status = new Map((res.body.segmentStatus as Array<{ segmentId: string; status: string }>).map((s) => [s.segmentId, s.status]));
    for (const i of [0, 2, 4, 6]) expect(status.get(ids[i]!)).toBe('completed');
    expect(status.get(segments[1]!.id)).toBe('none');
    expect(status.get(segments[2]!.id)).toBe('none');
    expect(segments.map((s) => s.id)).not.toContain(ids[1]);

    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 6, timelineVersion: 1 });
    // the other learner's row is unchanged until they open the lesson
    expect(await progressRow(b.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 7, timelineVersion: 0 });
    // past attempts, minutes, notebook and completions are unchanged (FR-031)
    expect(await history()).toEqual(before);

    const again = await lessonOf(a.accessToken, lesson.videoId);
    expect(again.body.progress.currentSegmentIdx).toBe(6);
    const bLesson = await lessonOf(b.accessToken, lesson.videoId);
    expect(bLesson.body.progress.currentSegmentIdx).toBe(6);
    expect(await progressRow(b.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 6, timelineVersion: 1 });
  });

  it('maps a learner two versions behind in one step; a deleted current sentence moves to the next one', async () => {
    const { mod, lesson, a, b } = await setup();
    const ids = lesson.segmentIds;
    await putProgress(a.accessToken, lesson.videoId, { currentSegmentIdx: 7 });
    await putProgress(b.accessToken, lesson.videoId, { currentSegmentIdx: 5 });

    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(s, 0))).toBe(1);
    // the second save deletes old sentences 1 and 5
    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(deleteSentence(s, 0), 3))).toBe(2);

    const resA = await lessonOf(a.accessToken, lesson.videoId);
    expect(resA.body.timelineVersion).toBe(2);
    expect(resA.body.segments[resA.body.progress.currentSegmentIdx].id).toBe(ids[7]);
    expect(resA.body.progress.currentSegmentIdx).toBe(4);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 4, timelineVersion: 2 });

    const resB = await lessonOf(b.accessToken, lesson.videoId);
    expect(resB.body.segments[resB.body.progress.currentSegmentIdx].id).toBe(ids[6]);
  });

  it('a learner at a version without a snapshot row is mapped from version 0', async () => {
    const { mod, lesson, a } = await setup();
    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(s, 0))).toBe(1);
    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(s, 0))).toBe(2);
    await prisma.timelineVersion.deleteMany({ where: { videoId: lesson.videoId, version: 1 } });
    // a learner stored at version 1 whose snapshot is gone: the original list is used
    await prisma.lessonProgress.create({
      data: { userId: a.userId, videoId: lesson.videoId, currentSegmentIdx: 6, timelineVersion: 1 },
    });
    const res = await lessonOf(a.accessToken, lesson.videoId);
    expect(res.body.segments[res.body.progress.currentSegmentIdx].id).toBe(lesson.segmentIds[6]);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ timelineVersion: 2 });
  });

  it('new progress rows store the current version; restart too', async () => {
    const { mod, lesson, a } = await setup();
    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(s, 0))).toBe(1);
    expect((await putProgress(a.accessToken, lesson.videoId, { currentSegmentIdx: 3 })).status).toBe(204);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 3, timelineVersion: 1 });
    const res = await lessonOf(a.accessToken, lesson.videoId);
    expect(res.body.progress.currentSegmentIdx).toBe(3);

    await prisma.lessonProgress.deleteMany({});
    const restart = await http().post(`/api/videos/${lesson.videoId}/restart`).set('Authorization', auth(a.accessToken));
    expect(restart.status).toBe(204);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 0, timelineVersion: 1 });
  });

  it('409 lesson_updated on a stale timelineVersion for attempts and progress; no field = old client, accepted', async () => {
    const { mod, lesson, a } = await setup();
    const t = a.accessToken;
    const ids = lesson.segmentIds;
    const loaded = await lessonOf(t, lesson.videoId);
    expect(loaded.body.timelineVersion).toBe(0);
    const session = await http().post('/api/sessions').set('Authorization', auth(t)).send({ videoId: lesson.videoId });
    expect(session.status).toBe(201);
    const sessionId = session.body.id as string;
    const start = (segmentId: string, extra: object = {}) =>
      http().post('/api/attempts').set('Authorization', auth(t)).send({ sessionId, segmentId, ...extra });
    const first = await start(ids[2]!, { timelineVersion: 0 });
    expect(first.status).toBe(201);
    const second = await start(ids[3]!, { timelineVersion: 0 });
    expect(second.status).toBe(201);

    expect(await save(mod.accessToken, lesson.videoId, (s) => deleteSentence(s, 0))).toBe(1);

    const stale = { code: 'lesson_updated', timelineVersion: 1 };
    const patch = (id: string, body: object) => http().patch(`/api/attempts/${id}`).set('Authorization', auth(t)).send(body);
    const finish = (id: string, body: object) =>
      http().post(`/api/attempts/${id}/finish`).set('Authorization', auth(t)).send(body);

    const p = await patch(first.body.id, { submits: 1, timelineVersion: 0 });
    expect(p.status).toBe(409);
    expectMatchesContract(p, 'PATCH', '/attempts/{id}');
    expect(p.body).toMatchObject(stale);
    const f = await finish(first.body.id, { outcome: 'completed', timelineVersion: 0 });
    expect(f.status).toBe(409);
    expectMatchesContract(f, 'POST', '/attempts/{id}/finish');
    expect(f.body).toMatchObject(stale);
    const s = await start(ids[4]!, { timelineVersion: 0 });
    expect(s.status).toBe(409);
    expectMatchesContract(s, 'POST', '/attempts');
    expect(s.body).toMatchObject(stale);
    const pr = await putProgress(t, lesson.videoId, { currentSegmentIdx: 2, timelineVersion: 0 });
    expect(pr.status).toBe(409);
    expectMatchesContract(pr, 'PUT', '/progress/{videoId}');
    expect(pr.body).toMatchObject(stale);
    // nothing was written by the refused calls
    expect(await prisma.segmentAttempt.findUniqueOrThrow({ where: { id: first.body.id } })).toMatchObject({
      status: 'in_progress',
      submits: 0,
    });
    expect(await prisma.lessonProgress.count()).toBe(0);
    expect(await prisma.segmentAttempt.count()).toBe(2);

    // the current version is accepted
    expect((await patch(first.body.id, { submits: 1, timelineVersion: 1 })).status).toBe(204);
    expect((await finish(first.body.id, { outcome: 'completed', timelineVersion: 1 })).status).toBe(200);
    expect((await start(ids[4]!, { timelineVersion: 1 })).status).toBe(201);
    expect((await putProgress(t, lesson.videoId, { currentSegmentIdx: 2, timelineVersion: 1 })).status).toBe(204);
    // old clients (no field) are accepted
    expect((await patch(second.body.id, { submits: 1 })).status).toBe(204);
    expect((await finish(second.body.id, { outcome: 'skipped' })).status).toBe(200);
    expect((await putProgress(t, lesson.videoId, { currentSegmentIdx: 1 })).status).toBe(204);
    expect(await progressRow(a.userId, lesson.videoId)).toMatchObject({ currentSegmentIdx: 1, timelineVersion: 1 });

    // a negative or non-integer version is an invalid body
    expect((await putProgress(t, lesson.videoId, { currentSegmentIdx: 1, timelineVersion: -1 })).status).toBe(400);
    expect((await start(ids[5]!, { timelineVersion: 'x' })).status).toBe(400);
  });
});
