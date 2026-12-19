import type { INestApplication } from '@nestjs/common';
import {
  deleteSentence,
  merge,
  moveLastWordToNext,
  type Sentence,
  setEnd,
  split,
} from '@dictation/timeline';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { TimelineWriter } from '../../src/lesson-editor/timeline-writer';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  asInput,
  type EditorSentenceDto,
  getHistory,
  getLesson,
  moderator,
  saveTimeline,
  type SentenceIn,
  seedLibraryLesson,
} from './editor-fixture';
import { createTestApp, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T038, T039 (US2, contracts/editor-api.md `PUT {base}/timeline`, research R3, R6,
 * data-model §3, §6): the whole sentence list is saved in one transaction; unchanged sentences
 * keep their row, changed ones are retired and inserted again.
 */
describe('PUT /moderation/lessons/{videoId}/timeline (spec 005 US2)', () => {
  let app: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    // 0.5 makes the fixture's 0.3 scores low-confidence on rows written by the editor
    app = await createTestApp({ LIBRARY_ENABLED: 'true', EDITOR_LOW_CONFIDENCE_SCORE: '0.5' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  async function setup(displayName: string | null = null) {
    const mod = await moderator(app, prisma, 'mod@example.com', displayName);
    const lesson = await seedLibraryLesson(prisma);
    const loaded = await getLesson(app, mod.accessToken, lesson.videoId);
    expect(loaded.status).toBe(200);
    const sentences = asInput(loaded.body.timeline.sentences as EditorSentenceDto[]);
    return { mod, lesson, sentences };
  }

  /** A finished attempt of a learner on `segmentId`, written directly. */
  async function attempt(userId: string, videoId: string, segmentId: string): Promise<string> {
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    const id = uuidv7();
    await prisma.segmentAttempt.create({
      data: { id, sessionId, segmentId, status: 'completed', score: 90, firstSubmitAccuracy: 1, endedAt: new Date() },
    });
    return id;
  }

  /** The edits of the main scenario (see the summary below). */
  function edit(before: SentenceIn[]): SentenceIn[] {
    let s = before as Sentence[];
    s = deleteSentence(s, 9); // delete the last sentence
    s = moveLastWordToNext(s, 7); // s7, s8 changed
    s = s.map((x, i) =>
      i === 6
        ? { ...x, words: x.words.map((w) => (w.w === 'rain' ? { ...w, w: 'snow', score: 0.99 } : w)) } // client sends a score: forced to null
        : x,
    );
    s = setEnd(s, 5, 18.0, 32.2); // trim
    s = merge(s, 3); // s3 + s4
    s = split(s, 1, 1); // "Professor Whitman" | "teaches history at Oxford."
    return s as SentenceIn[];
  }

  it('saves split, merge, move, trim, delete and a word edit; unchanged rows keep id, idx and attempts', async () => {
    const { mod, lesson, sentences } = await setup();
    const learnerId = mod.userId;
    const keptAttempt = await attempt(learnerId, lesson.videoId, lesson.segmentIds[0]!);
    const retiredAttempt = await attempt(learnerId, lesson.videoId, lesson.segmentIds[1]!);

    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: edit(sentences) });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'PUT', '/moderation/lessons/{videoId}/timeline');
    expect(res.body.version).toBe(1);
    expect(res.body.summary).toEqual({
      unchanged: 2,
      changed: 4,
      added: 3,
      retired: 8,
      splits: 1,
      merges: 1,
      deletes: 1,
      wordEdits: 1,
    });
    const out = res.body.sentences as EditorSentenceDto[];
    expect(out.map((s) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(out[0]!.id).toBe(lesson.segmentIds[0]);
    expect(out[3]!.id).toBe(lesson.segmentIds[2]);
    expect(out[0]!.translationPending).toBe(false);
    for (const i of [1, 2, 4, 5, 6, 7, 8]) {
      expect(lesson.segmentIds).not.toContain(out[i]!.id);
      expect(out[i]!.translationPending).toBe(true);
    }

    // the database: 9 active rows idx 0..8, 8 retired rows kept, attempts kept
    const active = await prisma.segment.findMany({ where: { videoId: lesson.videoId, retiredAt: null }, orderBy: { idx: 'asc' } });
    expect(active.map((s) => s.id)).toEqual(out.map((s) => s.id));
    expect(active.map((s) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const retired = await prisma.segment.findMany({ where: { videoId: lesson.videoId, retiredAt: { not: null } } });
    expect(retired.map((s) => s.id).sort()).toEqual(
      lesson.segmentIds.filter((id) => id !== lesson.segmentIds[0] && id !== lesson.segmentIds[2]).sort(),
    );
    expect(await prisma.segmentAttempt.count({ where: { id: { in: [keptAttempt, retiredAttempt] } } })).toBe(2);
    // the unchanged rows keep their content (translation, no words column)
    expect(active[0]).toMatchObject({ text: 'I am 20.', translationVi: 'Tôi 20 tuổi.', words: null, enrichPending: false, timelineVersion: 0 });

    // derived fields of the rows written by the editor (data-model §3)
    const [p1, p2] = [active[1]!, active[2]!];
    expect(p1).toMatchObject({
      text: 'Professor Whitman',
      editedText: null,
      translationVi: null,
      enrichPending: true,
      timelineVersion: 1,
      wordFrom: 3,
      wordTo: 4,
      lowConfidenceWordIdx: [1],
      properNouns: ['Whitman'],
    });
    expect(p1.speechRate).toBeCloseTo(2 / (p1.end - p1.start), 5);
    expect(p2).toMatchObject({ text: 'teaches history at Oxford.', properNouns: ['Oxford'], lowConfidenceWordIdx: [], wordFrom: 5, wordTo: 8 });
    expect(active[4]!.text).toBe('She picked it up on her way to the station. We are going to the store after class.');
    expect(active[5]!).toMatchObject({ end: 18, text: 'They wanted to receive the letter before Monday.', properNouns: ['Monday'] });
    const edited = active[6]!;
    expect(edited.text).toBe('There is a lot of snow in London today.');
    expect(edited.properNouns).toEqual(['London']);
    const editedWords = edited.words as Array<{ w: string; score: number | null }>;
    expect(editedWords.find((w) => w.w === 'snow')!.score).toBeNull();
    expect(editedWords.find((w) => w.w === 'London')!.score).toBe(0.95);
    expect(active[7]!.text).toBe("He couldn't believe it was already 7");
    expect(active[8]!.text).toBe("o'clock. Let's take a break and grab a coffee.");

    // the lesson row, the version rows and the audit row
    const video = await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } });
    expect(video).toMatchObject({ timelineVersion: 1, timelineSavedByUserId: mod.userId, timelineSavedByAdminId: null });
    expect(video.timelineSavedAt).toBeInstanceOf(Date);
    const versions = await prisma.timelineVersion.findMany({ where: { videoId: lesson.videoId }, orderBy: { version: 'asc' } });
    expect(versions.map((v) => v.version)).toEqual([0, 1]);
    expect(versions[0]).toMatchObject({ savedByUserId: null, savedByAdminId: null, sentencesBefore: 10, sentencesAfter: 10 });
    expect((versions[0]!.snapshot as unknown[]).length).toBe(10);
    expect(versions[1]).toMatchObject({ savedByUserId: mod.userId, savedByAdminId: null, sentencesBefore: 10, sentencesAfter: 9, restoredFrom: null });
    expect(versions[1]!.summary).toEqual(res.body.summary);
    const snapshot = versions[1]!.snapshot as Array<{ start: number; end: number; words: Array<{ w: string }> }>;
    expect(snapshot.map((s) => s.words.map((w) => w.w).join(' '))).toEqual(active.map((s) => s.text));
    expect(JSON.stringify(snapshot)).not.toContain('"id"');
    const audits = await prisma.auditEvent.findMany({ where: { kind: 'timeline_save' } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorUserId: mod.userId, adminId: null, outcome: 'success' });
    expect(audits[0]!.detail).toEqual({ videoId: lesson.videoId, fromVersion: 0, toVersion: 1, summary: res.body.summary });
    expect(JSON.stringify(audits[0]!.detail)).not.toContain('Whitman');

    // one enrich_sentences job of the library account
    const jobs = await prisma.job.findMany({ where: { type: 'enrich_sentences' } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ refId: lesson.videoId, status: 'queued', userId: video.userId });

    // the editor shows the saved timeline
    const again = await getLesson(app, mod.accessToken, lesson.videoId);
    expect(again.body.timeline).toMatchObject({ version: 1, savedBy: 'Moderator' });
    expect((again.body.timeline.sentences as EditorSentenceDto[]).map((s) => s.id)).toEqual(out.map((s) => s.id));
  });

  it('a save of the same list keeps every row; the history lists both versions newest first', async () => {
    const { mod, lesson, sentences } = await setup('Minh');
    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences });
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({ unchanged: 10, changed: 0, added: 0, retired: 0 });
    expect((res.body.sentences as EditorSentenceDto[]).map((s) => s.id)).toEqual(lesson.segmentIds);
    expect(await prisma.segment.count({ where: { videoId: lesson.videoId, retiredAt: { not: null } } })).toBe(0);
    expect(await prisma.job.count({ where: { type: 'enrich_sentences' } })).toBe(0);

    const history = await getHistory(app, mod.accessToken, lesson.videoId);
    expect(history.status).toBe(200);
    expectMatchesContract(history, 'GET', '/moderation/lessons/{videoId}/history');
    expect(history.body.versions.map((v: { version: number }) => v.version)).toEqual([1, 0]);
    expect(history.body.versions[0]).toMatchObject({ savedBy: 'Minh', restoredFrom: null, sentencesBefore: 10, sentencesAfter: 10 });
    expect(history.body.versions[1]).toMatchObject({ version: 0, savedBy: null });
  });

  it('409 timeline_conflict with savedAt and savedBy when someone saved since baseVersion; nothing written', async () => {
    const { mod, lesson, sentences } = await setup('Minh');
    const other = await moderator(app, prisma, 'other@example.com', 'Lan');
    expect((await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences })).status).toBe(200);

    const res = await saveTimeline(app, other.accessToken, lesson.videoId, {
      baseVersion: 0,
      sentences: deleteSentence(sentences as Sentence[], 0),
    });
    expect(res.status).toBe(409);
    expectMatchesContract(res, 'PUT', '/moderation/lessons/{videoId}/timeline');
    expect(res.body).toMatchObject({ code: 'timeline_conflict', savedBy: 'Minh', savedAt: expect.any(String) });
    expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).timelineVersion).toBe(1);
    expect(await prisma.segment.count({ where: { videoId: lesson.videoId, retiredAt: { not: null } } })).toBe(0);
  });

  it('422 invalid_timeline lists the blocking problems; nothing written', async () => {
    const { mod, lesson, sentences } = await setup();
    const bad = sentences.map((s) => ({ ...s, words: [...s.words] }));
    bad[2] = { ...bad[2]!, end: bad[2]!.start }; // end_before_start
    bad[4] = { ...bad[4]!, start: bad[3]!.end - 0.5 }; // overlap with sentence 3
    bad[9] = { ...bad[9]!, end: 40 }; // outside_media
    bad[6] = { ...bad[6]!, words: [] }; // no_words
    bad[7] = { ...bad[7]!, words: bad[7]!.words.map((w, i) => (i === 0 ? { ...w, w: 'two words' } : w)) }; // whitespace
    bad[8] = { ...bad[8]!, words: bad[8]!.words.map((w, i) => (i === 0 ? { ...w, w: 'x'.repeat(51) } : w)) };
    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: bad });
    expect(res.status).toBe(422);
    expectMatchesContract(res, 'PUT', '/moderation/lessons/{videoId}/timeline');
    expect(res.body.code).toBe('invalid_timeline');
    const found = (res.body.problems as Array<{ index: number; code: string }>).map((p) => `${p.index}:${p.code}`);
    expect(found).toEqual(
      expect.arrayContaining(['2:end_before_start', '4:overlap', '9:outside_media', '6:no_words', '7:word_too_long', '8:word_too_long']),
    );

    const none = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: [] });
    expect(none.status).toBe(422);
    expectMatchesContract(none, 'PUT', '/moderation/lessons/{videoId}/timeline');
    expect(none.body.problems).toEqual([{ index: 0, code: 'no_sentences', detail: expect.any(String) }]);

    // a changed word made only of punctuation is refused too (spec Edge Cases)
    const punct = sentences.map((s, i) => (i === 0 ? { ...s, words: s.words.map((w, k) => (k === 0 ? { ...w, w: '...' } : w)) } : s));
    const p = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: punct });
    expect(p.status).toBe(422);
    expect(p.body.problems).toEqual([expect.objectContaining({ index: 0, code: 'word_too_long' })]);

    // body that does not match the schema
    const schema = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: [{ start: 1 }] });
    expect(schema.status).toBe(422);
    const empty = await saveTimeline(app, mod.accessToken, lesson.videoId, {
      baseVersion: 0,
      sentences: sentences.map((s, i) => (i === 0 ? { ...s, words: [{ ...s.words[0]!, w: '' }] } : s)),
    });
    expect(empty.status).toBe(422);

    expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).timelineVersion).toBe(0);
    expect(await prisma.timelineVersion.count()).toBe(0);
    expect(await prisma.segment.count({ where: { retiredAt: { not: null } } })).toBe(0);
  });

  it('413 payload_too_large for a body over 2 MB; other routes keep their own limit', async () => {
    const { mod, lesson, sentences } = await setup();
    const big = { baseVersion: 0, sentences, padding: 'x'.repeat(2 * 1024 * 1024 + 10) };
    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, big);
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('payload_too_large');
    // routing ignores case, so the limit does too (security review L2)
    const upper = await request(app.getHttpServer())
      .put(`/api/Moderation/lessons/${lesson.videoId}/Timeline`)
      .set('Authorization', `Bearer ${mod.accessToken}`)
      .send(big);
    expect(upper.status).toBe(413);
    // the global limit is unchanged: a 3 MB body elsewhere is not refused as too large
    const other = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'a@example.com', password: 'p', padding: 'x'.repeat(3 * 1024 * 1024) });
    expect(other.status).not.toBe(413);
  });

  it('404 not_found when the lesson was removed from the library before the save; nothing written', async () => {
    const { mod, lesson, sentences } = await setup();
    await prisma.video.update({ where: { id: lesson.videoId }, data: { removedAt: new Date() } });
    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: deleteSentence(sentences as Sentence[], 0) });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('not_found');
    expect(await prisma.segment.count({ where: { retiredAt: { not: null } } })).toBe(0);
    expect(await prisma.timelineVersion.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { kind: 'timeline_save' } })).toBe(0);
  });

  it('404 for a learner lesson, also the moderator’s own', async () => {
    const mod = await moderator(app, prisma);
    const own = await seedFixtureLesson(prisma, mod.userId);
    const res = await saveTimeline(app, mod.accessToken, own.videoId, {
      baseVersion: 0,
      sentences: [{ start: 0.5, end: 1.8, words: [{ w: 'Hi', start: 0.5, end: 1, score: null }] }],
    });
    expect(res.status).toBe(404);
  });

  it('403 when the role was removed while the editor was open', async () => {
    const { mod, lesson, sentences } = await setup();
    await prisma.user.update({ where: { id: mod.userId }, data: { isModerator: false } });
    const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('not_moderator');
  });

  // T039 (SC-003)
  it('a failure after retiring rows rolls everything back: old timeline and version unchanged', async () => {
    const { mod, lesson, sentences } = await setup();
    const before = await prisma.segment.findMany({ where: { videoId: lesson.videoId }, orderBy: { idx: 'asc' } });
    const spy = jest
      .spyOn(TimelineWriter.prototype as unknown as { insertSentences: () => Promise<void> }, 'insertSentences')
      .mockRejectedValueOnce(new Error('injected failure'));
    try {
      const res = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: edit(sentences) });
      expect(res.status).toBe(500);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(await prisma.segment.findMany({ where: { videoId: lesson.videoId }, orderBy: { idx: 'asc' } })).toEqual(before);
    const video = await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } });
    expect(video).toMatchObject({ timelineVersion: 0, timelineSavedAt: null, timelineSavedByUserId: null });
    expect(await prisma.timelineVersion.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { kind: 'timeline_save' } })).toBe(0);
    expect(await prisma.job.count({ where: { type: 'enrich_sentences' } })).toBe(0);

    // the same save works afterwards
    const ok = await saveTimeline(app, mod.accessToken, lesson.videoId, { baseVersion: 0, sentences: edit(sentences) });
    expect(ok.status).toBe(200);
  });
});
