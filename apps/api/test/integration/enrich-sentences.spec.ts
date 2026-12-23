import type { INestApplication } from '@nestjs/common';
import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import { deleteSentence, replaceWord, type Sentence, split } from '@dictation/timeline';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import {
  asInput,
  type EditorSentenceDto,
  getLesson,
  moderator,
  saveTimeline,
  type SentenceIn,
  seedLibraryLesson,
} from './editor-fixture';
import { createDeviceToken, createTestApp, createUser, disconnectTestPrisma, testPrisma, truncateAll } from './setup';

/**
 * Spec 005 T040 (US2, research R7, contracts/ingest-api-delta.md): translations and vocabulary of
 * sentences saved by the lesson editor are made by one coalesced `enrich_sentences` job per
 * lesson; the payload is built at claim time; the result is written only to active rows.
 */
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const payloadValid = ajv.compile({ $defs: ingestSchemaJson.$defs, $ref: '#/$defs/EnrichSentencesPayload' });

interface ClaimedSentence {
  segmentId: string;
  text: string;
}

describe('enrich_sentences jobs (spec 005 US2)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const minWord = { minWordS: 0.05 };

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true', WORKER_DAILY_JOB_CAP: '3', PLAYLIST_DAILY_BUDGET: '3' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string, types = ['transcribe', 'estimate_level', 'enrich_sentences']) =>
    ingest(token, '/jobs/next', { types });
  const result = (token: string, jobId: string, body: unknown) => ingest(token, `/jobs/${jobId}/result`, body);

  async function libraryDevice() {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary: true } });
    return d;
  }

  async function setup() {
    const mod = await moderator(app, prisma);
    const lesson = await seedLibraryLesson(prisma);
    const loaded = await getLesson(app, mod.accessToken, lesson.videoId);
    const sentences = asInput(loaded.body.timeline.sentences as EditorSentenceDto[]);
    const device = await libraryDevice();
    return { mod, lesson, sentences, device };
  }

  async function save(token: string, videoId: string, baseVersion: number, sentences: SentenceIn[]) {
    const res = await saveTimeline(app, token, videoId, { baseVersion, sentences });
    expect(res.status).toBe(200);
    return res.body as { version: number; sentences: EditorSentenceDto[] };
  }

  async function activeRows(videoId: string) {
    return prisma.segment.findMany({ where: { videoId, retiredAt: null }, orderBy: { idx: 'asc' } });
  }

  it('one queued job after several saves; the payload is built at claim time from active pending rows', async () => {
    const { mod, lesson, sentences, device } = await setup();
    // save 1: split sentence 1; save 2: edit a word of sentence 6 and delete the first split part
    const first = await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 1, 1) as SentenceIn[]);
    let s = asInput(first.sentences) as Sentence[];
    s = replaceWord(s, 7, 5, 'snow', minWord);
    s = deleteSentence(s, 1);
    await save(mod.accessToken, lesson.videoId, 1, s as SentenceIn[]);

    const jobs = await prisma.job.findMany({ where: { type: 'enrich_sentences' } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.status).toBe('queued');

    const res = await next(device.token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ jobId: jobs[0]!.id, type: 'enrich_sentences', attempt: 1, payload: expect.any(Object) });
    expect(payloadValid(res.body.payload)).toBe(true);
    expect(Object.keys(res.body.payload)).toEqual(['sentences']);
    const pending = (await activeRows(lesson.videoId)).filter((r) => r.enrichPending);
    expect(res.body.payload.sentences).toEqual(pending.map((r) => ({ segmentId: r.id, text: r.text })));
    expect((res.body.payload.sentences as ClaimedSentence[]).map((x) => x.text)).toEqual([
      'teaches history at Oxford.',
      'There is a lot of snow in London today.',
    ]);
    // no account data
    const json = JSON.stringify(res.body);
    expect(json).not.toContain(mod.userId);
    expect(json).not.toContain('@');
    expect(json).not.toContain(jobs[0]!.userId);
    // counts toward today's worker cap
    expect((await prisma.workerDayCount.findMany()).map((d) => d.claimed)).toEqual([1]);
    // the lesson stays ready
    expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).status).toBe('ready');
  });

  it('a save while the job is processing queues one new job for the new rows', async () => {
    const { mod, lesson, sentences, device } = await setup();
    const first = await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 1, 1) as SentenceIn[]);
    expect((await next(device.token)).status).toBe(200);
    await save(mod.accessToken, lesson.videoId, 1, replaceWord(asInput(first.sentences) as Sentence[], 7, 5, 'snow', minWord) as SentenceIn[]);
    const current = asInput((await getLesson(app, mod.accessToken, lesson.videoId)).body.timeline.sentences);
    await save(mod.accessToken, lesson.videoId, 2, replaceWord(current as Sentence[], 0, 0, 'We', minWord) as SentenceIn[]);
    const jobs = await prisma.job.findMany({ where: { type: 'enrich_sentences' }, orderBy: { createdAt: 'asc' } });
    expect(jobs.map((j) => j.status)).toEqual(['processing', 'queued']);
  });

  it('writes translation and checked vocabulary to active same-text rows only; clears enrich_pending', async () => {
    const { mod, lesson, sentences, device } = await setup();
    const saved = await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 3, 3) as SentenceIn[]);
    // "She picked it up" | "on her way to the station."
    const claim = await next(device.token);
    const claimed = claim.body.payload.sentences as ClaimedSentence[];
    expect(claimed.map((c) => c.text)).toEqual(['She picked it up', 'on her way to the station.']);
    const [a, b] = claimed as [ClaimedSentence, ClaimedSentence];
    const otherLessonRow = saved.sentences[0]!.id; // an unchanged row of the lesson: not claimed

    const vocab = (o: Record<string, unknown>) => ({
      type: 'word',
      text: 'station',
      lemma: 'station',
      wordFrom: 5,
      wordTo: 5,
      pos: 'NOUN',
      meaningEn: 'a place where trains stop',
      meaningVi: 'nhà ga',
      cefr: 'A1',
      ...o,
    });
    const body = {
      sentences: [
        {
          segmentId: a.segmentId,
          translationVi: 'Cô ấy nhặt nó lên',
          vocab: [
            // "picked up" exists already in the lesson (sentence 3's vocabulary was on the retired row: not active) → kept
            vocab({ type: 'phrasal_verb', text: 'picked up', lemma: 'pick up', wordFrom: 1, wordTo: 3, pos: 'VERB' }),
            vocab({ text: 'station', wordFrom: 9, wordTo: 9 }), // outside the sentence → dropped
          ],
        },
        {
          segmentId: b.segmentId,
          translationVi: 'trên đường đến nhà ga.',
          vocab: [
            vocab({ wordFrom: 5, wordTo: 5 }), // "station." → kept
            vocab({ text: 'a lot of', lemma: 'A lot of', type: 'collocation', wordFrom: 0, wordTo: 2 }), // does not match → dropped
            vocab({ text: 'way', lemma: 'way', wordFrom: 2, wordTo: 2 }),
          ],
        },
        { segmentId: uuidv7(), translationVi: 'x', vocab: [] }, // unknown id → ignored
        { segmentId: otherLessonRow, translationVi: 'not claimed', vocab: [] }, // not pending → ignored
      ],
    };
    const res = await result(device.token, claim.body.jobId, body);
    expect(res.status).toBe(204);

    const rowA = await prisma.segment.findUniqueOrThrow({ where: { id: a.segmentId } });
    const rowB = await prisma.segment.findUniqueOrThrow({ where: { id: b.segmentId } });
    expect(rowA).toMatchObject({ translationVi: 'Cô ấy nhặt nó lên', enrichPending: false });
    expect(rowB).toMatchObject({ translationVi: 'trên đường đến nhà ga.', enrichPending: false });
    expect((await prisma.segment.findUniqueOrThrow({ where: { id: otherLessonRow } })).translationVi).toBe('Tôi 20 tuổi.');
    const items = await prisma.$queryRaw<Array<{ segment_id: string; lemma: string; wf: number; wt: number }>>`
      SELECT segment_id::text, lemma, lower(word_range) AS wf, upper(word_range) - 1 AS wt
      FROM vocab_items WHERE segment_id IN (${a.segmentId}::uuid, ${b.segmentId}::uuid) ORDER BY lemma`;
    expect(items).toEqual([
      { segment_id: a.segmentId, lemma: 'pick up', wf: 1, wt: 3 },
      { segment_id: b.segmentId, lemma: 'station', wf: 5, wt: 5 },
      { segment_id: b.segmentId, lemma: 'way', wf: 2, wt: 2 },
    ]);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: claim.body.jobId } })).status).toBe('done');
    // the editor shows the translation as done
    const editor = await getLesson(app, mod.accessToken, lesson.videoId);
    expect((editor.body.timeline.sentences as EditorSentenceDto[]).every((s) => !s.translationPending)).toBe(true);

    // repeated result: no-op (no duplicate vocabulary)
    expect((await result(device.token, claim.body.jobId, body)).status).toBe(204);
    expect(await prisma.vocabItem.count({ where: { segmentId: { in: [a.segmentId, b.segmentId] } } })).toBe(3);
  });

  it('drops lemmas already in the lesson; a null translation keeps the row pending; a retired row is ignored', async () => {
    const { mod, lesson, sentences, device } = await setup();
    // edit sentence 6 ("There is a lot of rain in London today.") and split sentence 8
    let s = replaceWord(sentences as Sentence[], 6, 5, 'snow', minWord);
    s = split(s, 8, 3); // "Let's take a break" | "and grab a coffee."
    await save(mod.accessToken, lesson.videoId, 0, s as SentenceIn[]);
    const claim = await next(device.token);
    const claimed = claim.body.payload.sentences as ClaimedSentence[];
    expect(claimed.map((c) => c.text)).toEqual([
      'There is a lot of snow in London today.',
      "Let's take a break",
      'and grab a coffee.',
    ]);
    const [snow, takeBreak, coffee] = claimed as [ClaimedSentence, ClaimedSentence, ClaimedSentence];

    // meanwhile the moderator deletes "and grab a coffee." (its row is retired)
    const current = asInput((await getLesson(app, mod.accessToken, lesson.videoId)).body.timeline.sentences);
    const coffeeIdx = current.findIndex((x) => x.id === coffee.segmentId);
    await save(mod.accessToken, lesson.videoId, 1, deleteSentence(current as Sentence[], coffeeIdx) as SentenceIn[]);

    const item = (o: Record<string, unknown>) => ({
      type: 'collocation',
      pos: 'VERB',
      meaningEn: 'm',
      meaningVi: 'm',
      cefr: null,
      ...o,
    });
    const res = await result(device.token, claim.body.jobId, {
      sentences: [
        // sentence 6 was retired with its "a lot of" item, so the lemma is new here; the translation failed
        { segmentId: snow.segmentId, translationVi: null, vocab: [item({ text: 'a lot of', lemma: 'a lot of', wordFrom: 2, wordTo: 4 })] },
        {
          segmentId: takeBreak.segmentId,
          translationVi: 'Hãy nghỉ một chút',
          vocab: [
            item({ text: 'take a break', lemma: 'take a break', wordFrom: 1, wordTo: 3 }),
            item({ text: 'take a break', lemma: 'Take a break', wordFrom: 1, wordTo: 3 }), // duplicate lemma in the same result
          ],
        },
        { segmentId: coffee.segmentId, translationVi: 'và uống cà phê.', vocab: [item({ text: 'grab', lemma: 'grab', wordFrom: 1, wordTo: 1, type: 'word' })] },
      ],
    });
    expect(res.status).toBe(204);

    // null translation: nothing written, still pending
    const rowSnow = await prisma.segment.findUniqueOrThrow({ where: { id: snow.segmentId } });
    expect(rowSnow).toMatchObject({ translationVi: null, enrichPending: true });
    expect(await prisma.vocabItem.count({ where: { segmentId: snow.segmentId } })).toBe(0);
    // written once
    expect(await prisma.segment.findUniqueOrThrow({ where: { id: takeBreak.segmentId } })).toMatchObject({
      translationVi: 'Hãy nghỉ một chút',
      enrichPending: false,
    });
    expect(await prisma.vocabItem.count({ where: { segmentId: takeBreak.segmentId } })).toBe(1);
    // retired row: ignored
    expect(await prisma.segment.findUniqueOrThrow({ where: { id: coffee.segmentId } })).toMatchObject({ translationVi: null });
    expect(await prisma.vocabItem.count({ where: { segmentId: coffee.segmentId } })).toBe(0);

  });

  it('drops a vocabulary lemma already present in an active sentence of the lesson', async () => {
    const { mod, lesson, sentences, device } = await setup();
    // the fixture lesson has "a lot of" (sentence 6) and "take a break" (sentence 8)
    await save(mod.accessToken, lesson.videoId, 0, replaceWord(sentences as Sentence[], 5, 0, 'We', minWord) as SentenceIn[]);
    const claim = await next(device.token);
    const [row] = claim.body.payload.sentences as [ClaimedSentence];
    expect(row.text).toBe('We wanted to receive the letter before Monday.');
    await result(device.token, claim.body.jobId, {
      sentences: [
        {
          segmentId: row.segmentId,
          translationVi: 'Chúng tôi muốn nhận lá thư trước thứ Hai.',
          vocab: [
            { type: 'word', text: 'letter', lemma: 'Take a break', wordFrom: 5, wordTo: 5, pos: 'NOUN', meaningEn: 'm', meaningVi: 'm', cefr: null },
            { type: 'word', text: 'receive', lemma: 'receive', wordFrom: 3, wordTo: 3, pos: 'VERB', meaningEn: 'm', meaningVi: 'm', cefr: 'A2' },
          ],
        },
      ],
    });
    const lemmas = (await prisma.vocabItem.findMany({ where: { segmentId: row.segmentId } })).map((v) => v.lemma);
    expect(lemmas).toEqual(['receive']);
  });

  it('accepts the stages translating and vocabulary; an invalid result fails the attempt; rows stay pending on fail', async () => {
    const { mod, lesson, sentences, device } = await setup();
    await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 1, 1) as SentenceIn[]);
    const claim = await next(device.token);
    for (const stage of ['translating', 'vocabulary']) {
      expect((await ingest(device.token, `/jobs/${claim.body.jobId}/stage`, { stage })).status).toBe(204);
    }
    expect((await prisma.job.findUniqueOrThrow({ where: { id: claim.body.jobId } })).stage).toBe('vocabulary');

    const bad = await result(device.token, claim.body.jobId, { sentences: [{ segmentId: uuidv7(), vocab: [] }] });
    expect(bad.status).toBe(422);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: claim.body.jobId } })).status).toBe('queued');

    const again = await next(device.token);
    expect(again.body.jobId).toBe(claim.body.jobId);
    expect((await ingest(device.token, `/jobs/${claim.body.jobId}/fail`, { error: 'model down', retryable: false })).status).toBe(204);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: claim.body.jobId } })).status).toBe('failed');
    expect((await activeRows(lesson.videoId)).filter((r) => r.enrichPending)).toHaveLength(2);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: lesson.videoId } })).status).toBe('ready');
  });

  it('a job with no pending rows left at claim time is completed with no work', async () => {
    const { mod, lesson, sentences, device } = await setup();
    await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 1, 1) as SentenceIn[]);
    await prisma.segment.updateMany({ where: { videoId: lesson.videoId }, data: { enrichPending: false } });
    const res = await next(device.token);
    expect(res.status).toBe(204);
    expect((await prisma.job.findFirstOrThrow({ where: { type: 'enrich_sentences' } })).status).toBe('done');
  });

  it('at most 500 sentences per job; the rest get a new job after the result', async () => {
    const { mod, lesson, sentences, device } = await setup();
    await save(mod.accessToken, lesson.videoId, 0, split(sentences as Sentence[], 1, 1) as SentenceIn[]);
    // 505 more pending rows (written directly; times after the lesson do not matter here)
    await prisma.segment.createMany({
      data: Array.from({ length: 505 }, (_, i) => ({
        id: uuidv7(),
        videoId: lesson.videoId,
        idx: 100 + i,
        start: 100 + i,
        end: 100.5 + i,
        text: `Word${i}`,
        wordFrom: 0,
        wordTo: 0,
        speechRate: 2,
        timelineVersion: 1,
        enrichPending: true,
      })),
    });
    const claim = await next(device.token);
    const claimed = claim.body.payload.sentences as ClaimedSentence[];
    expect(claimed).toHaveLength(500);
    expect(payloadValid(claim.body.payload)).toBe(true);
    await result(device.token, claim.body.jobId, {
      sentences: claimed.map((c) => ({ segmentId: c.segmentId, translationVi: 't', vocab: [] })),
    });
    const jobs = await prisma.job.findMany({ where: { type: 'enrich_sentences' }, orderBy: { createdAt: 'asc' } });
    expect(jobs.map((j) => j.status)).toEqual(['done', 'queued']);
    const second = await next(device.token);
    expect((second.body.payload.sentences as ClaimedSentence[]).length).toBe(7);
  });
});
