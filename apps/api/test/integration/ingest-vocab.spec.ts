import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createDeviceToken, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T093 (US4): the api re-checks each vocabulary item of a worker result (F-22, Principle II).
// `wordFrom`/`wordTo` of an item are positions of the words of the segment's text
// (contracts/ingest-api.md); its text must match those words after `normalizeTokens`.

const words = (text: string, from: number) =>
  text.split(' ').map((w, i) => ({ w, start: from + i * 0.4, end: from + i * 0.4 + 0.3, score: 0.9 }));

const SEGMENTS = [
  { idx: 0, text: 'She picked it up on her way.' },
  { idx: 1, text: "I'm taking a break now." },
  { idx: 2, text: 'Good morning, everyone!' },
];

function resultWith(vocabItems: Array<Record<string, unknown>>) {
  const allWords: ReturnType<typeof words> = [];
  const segments = SEGMENTS.map((s, i) => {
    const start = i * 5;
    const w = words(s.text, start);
    const wordFrom = allWords.length;
    allWords.push(...w);
    return {
      idx: s.idx,
      start,
      end: w.at(-1)!.end,
      text: s.text,
      translationVi: null,
      wordFrom,
      wordTo: allWords.length - 1,
      speechRate: 2.5,
    };
  });
  return { pipelineVersion: '1.0.0', title: 'Vocab test', durationS: 15, words: allWords, segments, vocabItems };
}

const item = (segmentIdx: number, text: string, wordFrom: number, wordTo: number) => ({
  segmentIdx,
  type: wordFrom === wordTo ? 'word' : 'collocation',
  text,
  lemma: text.toLowerCase(),
  wordFrom,
  wordTo,
  pos: 'X',
  meaningEn: `meaning of ${text}`,
  meaningVi: `nghĩa của ${text}`,
  cefr: 'B1',
});

describe('ingest: vocabulary re-check (US4, F-22)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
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

  async function submit(vocabItems: Array<Record<string, unknown>>) {
    const learner = await loginAs(app);
    const device = await createDeviceToken(learner.userId);
    const added = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(added.status).toBe(201);
    const claimed = await ingest(device.token, '/jobs/next', { types: ['transcribe'] });
    expect(claimed.status).toBe(200);
    const res = await ingest(device.token, `/jobs/${claimed.body.jobId as string}/result`, resultWith(vocabItems));
    expect(res.status).toBe(204);
    const stored = await testPrisma().$queryRaw<Array<{ idx: number; text: string; lo: number; hi: number }>>`
      SELECT g.idx, v.text, lower(v.word_range) AS lo, upper(v.word_range) - 1 AS hi
      FROM vocab_items v JOIN segments g ON g.id = v.segment_id
      ORDER BY g.idx, lower(v.word_range), v.text`;
    return stored;
  }

  it('stores items whose text matches their words in the segment', async () => {
    const stored = await submit([
      item(0, 'picked', 1, 1),
      item(2, 'good morning', 0, 1),
      item(1, 'break', 3, 3),
    ]);
    expect(stored).toEqual([
      { idx: 0, text: 'picked', lo: 1, hi: 1 },
      { idx: 1, text: 'break', lo: 3, hi: 3 },
      { idx: 2, text: 'good morning', lo: 0, hi: 1 },
    ]);
  });

  it('matches after normalisation: case, punctuation and apostrophes; contractions are not expanded', async () => {
    const stored = await submit([
      item(2, 'Everyone', 2, 2),
      item(1, 'I’m', 0, 0), // curly apostrophe
      item(1, 'I am', 0, 0), // "I'm" is not expanded (owner decision 2026-12-10)
      item(0, 'way', 6, 6),
    ]);
    expect(stored.map((s) => s.text)).toEqual(['way', 'I’m', 'Everyone']);
  });

  it('keeps a split phrasal verb whose range starts and ends with its words ("picked up" in "picked it up")', async () => {
    const stored = await submit([item(0, 'picked up', 1, 3)]);
    expect(stored).toEqual([{ idx: 0, text: 'picked up', lo: 1, hi: 3 }]);
  });

  it('drops items whose text does not match their words, and stores the rest', async () => {
    const stored = await submit([
      item(0, 'picked up', 1, 2), // range is "picked it"
      item(0, 'picked up', 0, 3), // range starts with "She"
      item(1, 'take a break', 1, 3), // "taking a break": another word form
      item(2, 'morning', 0, 0), // range is "Good"
      item(2, 'everyone', 2, 2),
    ]);
    expect(stored).toEqual([{ idx: 2, text: 'everyone', lo: 2, hi: 2 }]);
  });

  it('drops items whose range is outside the segment, or whose segment does not exist', async () => {
    const stored = await submit([
      item(2, 'everyone', 2, 3), // segment 2 has 3 words (0–2)
      item(0, 'way', 7, 7),
      item(5, 'good', 0, 0),
      item(1, 'now', 4, 4),
    ]);
    expect(stored).toEqual([{ idx: 1, text: 'now', lo: 4, hi: 4 }]);
  });

  it('drops an item with no word tokens', async () => {
    const stored = await submit([item(0, '...', 1, 1), item(0, 'up', 3, 3)]);
    expect(stored.map((s) => s.text)).toEqual(['up']);
  });
});
