import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_TITLE, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T092 (US4): notebook, due cards and reviews (F-24..F-27, FR-053, FR-054, Principle III).
describe('notebook, cards and reviews (US4)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const DAY_MS = 24 * 60 * 60 * 1000;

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

  const auth = (token: string) => `Bearer ${token}`;
  const save = (token: string, body: unknown) =>
    http().post('/api/notebook').set('Authorization', auth(token)).send(body as object);
  const list = (token: string) => http().get('/api/notebook').set('Authorization', auth(token));
  const due = (token: string) => http().get('/api/cards/due').set('Authorization', auth(token));
  const review = (token: string, body: unknown) =>
    http().post('/api/reviews').set('Authorization', auth(token)).send(body as object);

  async function setup(email = 'owner@example.com') {
    const { userId, accessToken } = await loginAs(app, email);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    const vocab = await testPrisma().vocabItem.findMany({
      where: { segment: { videoId } },
      select: { id: true, text: true, segmentId: true },
    });
    const vocabId = (text: string) => vocab.find((v) => v.text === text)!.id;
    return { userId, accessToken, videoId, segmentIds, vocabId };
  }

  describe('POST /api/notebook', () => {
    it('201: saves a vocabulary item with its source sentence and a new card in box 1, due now', async () => {
      const { accessToken, videoId, segmentIds, vocabId } = await setup();
      const before = Date.now();
      const res = await save(accessToken, { vocabItemId: vocabId('take a break'), note: 'useful' });
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/notebook');
      expect(res.body).toEqual({
        id: expect.any(String),
        vocabItemId: vocabId('take a break'),
        segmentId: segmentIds[8],
        videoId,
        videoTitle: FIXTURE_TITLE,
        text: 'take a break',
        note: 'useful',
        meaningEn: 'to stop working or doing something for a short time',
        meaningVi: 'nghỉ giải lao',
        sentenceText: "Let's take a break and grab a coffee.",
        createdAt: expect.any(String),
        card: { id: expect.any(String), box: 1, dueAt: expect.any(String) },
        sourceRemoved: false,
      });
      const dueAt = Date.parse(res.body.card.dueAt as string);
      expect(dueAt).toBeGreaterThanOrEqual(before - 1000);
      expect(dueAt).toBeLessThanOrEqual(Date.now() + 1000);
    });

    it('200: saving the same vocabulary item again returns the existing entry (no duplicate card)', async () => {
      const { accessToken, vocabId } = await setup();
      const first = await save(accessToken, { vocabItemId: vocabId('a lot of') });
      const again = await save(accessToken, { vocabItemId: vocabId('a lot of') });
      expect(again.status).toBe(200);
      expectMatchesContract(again, 'POST', '/notebook');
      expect(again.body.id).toBe(first.body.id);
      expect(await testPrisma().notebookEntry.count()).toBe(1);
      expect(await testPrisma().card.count()).toBe(1);
    });

    it('201: saves a manual phrase of the sentence (F-25) without meanings', async () => {
      const { accessToken, segmentIds } = await setup();
      const res = await save(accessToken, { segmentId: segmentIds[3], text: 'on her way' });
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/notebook');
      expect(res.body).toMatchObject({
        vocabItemId: null,
        segmentId: segmentIds[3],
        text: 'on her way',
        note: null,
        meaningEn: null,
        meaningVi: null,
        sentenceText: 'She picked it up on her way to the station.',
        card: { box: 1 },
      });
    });

    it('200: the same manual phrase of the same sentence (case and spaces ignored) is not saved twice', async () => {
      const { accessToken, segmentIds } = await setup();
      const first = await save(accessToken, { segmentId: segmentIds[3], text: 'on her way' });
      const again = await save(accessToken, { segmentId: segmentIds[3], text: '  On  her WAY ' });
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
      expect(await testPrisma().notebookEntry.count()).toBe(1);
    });

    it('trims the manual phrase and checks it against the corrected text when there is one', async () => {
      const { accessToken, segmentIds } = await setup();
      await testPrisma().segment.update({
        where: { id: segmentIds[3]! },
        data: { editedText: 'She lifted the box on her way to the old station.' },
      });
      const ok = await save(accessToken, { segmentId: segmentIds[3], text: ' the old station. ' });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ text: 'the old station.', sentenceText: 'She lifted the box on her way to the old station.' });
      const gone = await save(accessToken, { segmentId: segmentIds[3], text: 'picked it up' });
      expect(gone.status).toBe(422);
      expect(gone.body.code).toBe('phrase_not_in_sentence');
    });

    it('422 phrase_not_in_sentence when the words are not in the sentence in order', async () => {
      const { accessToken, segmentIds } = await setup();
      for (const text of ['way her on', 'by train', '!!!']) {
        const res = await save(accessToken, { segmentId: segmentIds[3], text });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('phrase_not_in_sentence');
      }
      expect(await testPrisma().notebookEntry.count()).toBe(0);
    });

    it('400 for an invalid body', async () => {
      const { accessToken, segmentIds } = await setup();
      for (const body of [{}, { segmentId: segmentIds[3] }, { text: 'way' }, { vocabItemId: 'nope' }, { segmentId: segmentIds[3], text: '' }]) {
        expect((await save(accessToken, body)).status).toBe(400);
      }
    });

    it('404 for an unknown item or sentence, or one of another learner (Principle III)', async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      expect((await save(other.accessToken, { vocabItemId: owner.vocabId('a lot of') })).status).toBe(404);
      expect((await save(other.accessToken, { segmentId: owner.segmentIds[3], text: 'on her way' })).status).toBe(404);
      expect((await save(owner.accessToken, { vocabItemId: uuidv7() })).status).toBe(404);
      expect((await save(owner.accessToken, { segmentId: uuidv7(), text: 'way' })).status).toBe(404);
      expect(await testPrisma().notebookEntry.count()).toBe(0);
    });
  });

  describe('GET /api/notebook', () => {
    it('lists only the learner’s own entries, newest first', async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      await save(owner.accessToken, { vocabItemId: owner.vocabId('a lot of') });
      await save(owner.accessToken, { segmentId: owner.segmentIds[3], text: 'on her way' });
      await save(other.accessToken, { vocabItemId: other.vocabId('take a break') });

      const res = await list(owner.accessToken);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/notebook');
      expect(res.body.map((e: { text: string }) => e.text)).toEqual(['on her way', 'a lot of']);
    });

    it('keeps an entry when its vocabulary item is replaced by a new worker result', async () => {
      const { accessToken, vocabId } = await setup();
      const saved = await save(accessToken, { vocabItemId: vocabId('picked up') });
      await testPrisma().vocabItem.delete({ where: { id: vocabId('picked up') } });

      const res = await list(accessToken);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({ id: saved.body.id, vocabItemId: null, text: 'picked up' });
      expectMatchesContract(res, 'GET', '/notebook');
    });

    it('keeps the meanings copied at save time when the vocabulary item is replaced', async () => {
      const { accessToken, vocabId } = await setup();
      const saved = await save(accessToken, { vocabItemId: vocabId('take a break') });
      await testPrisma().vocabItem.delete({ where: { id: vocabId('take a break') } });

      const res = await list(accessToken);
      expect(res.body[0]).toMatchObject({
        id: saved.body.id,
        vocabItemId: null,
        meaningEn: 'to stop working or doing something for a short time',
        meaningVi: 'nghỉ giải lao',
      });
      const cards = await due(accessToken);
      expect(cards.body[0]).toMatchObject({ meaningEn: 'to stop working or doing something for a short time', meaningVi: 'nghỉ giải lao' });
    });

    it('401 without a token', async () => {
      expect((await http().get('/api/notebook')).status).toBe(401);
    });
  });

  describe('GET /api/cards/due and POST /api/reviews', () => {
    it('a new card is due at once with its front, meanings and source sentence (F-27)', async () => {
      const { accessToken, vocabId } = await setup();
      await save(accessToken, { vocabItemId: vocabId('take a break') });
      const res = await due(accessToken);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/cards/due');
      expect(res.body).toEqual([
        {
          id: expect.any(String),
          box: 1,
          dueAt: expect.any(String),
          front: 'take a break',
          meaningEn: 'to stop working or doing something for a short time',
          meaningVi: 'nghỉ giải lao',
          sentenceText: "Let's take a break and grab a coffee.",
        },
      ]);
    });

    it('Remember: box 1 → 2, due after 2 days, a review is stored, the card is no longer due', async () => {
      const { accessToken, vocabId } = await setup();
      const saved = await save(accessToken, { vocabItemId: vocabId('take a break') });
      const cardId = saved.body.card.id as string;
      const before = Date.now();
      const res = await review(accessToken, { cardId, remembered: true });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/reviews');
      expect(res.body).toMatchObject({ id: cardId, box: 2, front: 'take a break' });
      const dueAt = Date.parse(res.body.dueAt as string);
      expect(dueAt).toBeGreaterThanOrEqual(before + 2 * DAY_MS - 1000);
      expect(dueAt).toBeLessThanOrEqual(Date.now() + 2 * DAY_MS + 1000);

      const reviews = await testPrisma().review.findMany({ where: { cardId } });
      expect(reviews).toEqual([expect.objectContaining({ cardId, remembered: true })]);
      expect((await due(accessToken)).body).toEqual([]);
    });

    it('Forget sends the card back to box 1, due after 1 day; box 5 stays at 5', async () => {
      const { accessToken, vocabId } = await setup();
      const saved = await save(accessToken, { vocabItemId: vocabId('take a break') });
      const cardId = saved.body.card.id as string;
      await testPrisma().card.update({ where: { id: cardId }, data: { box: 4, dueAt: new Date(Date.now() - 1000) } });

      const forgot = await review(accessToken, { cardId, remembered: false });
      expect(forgot.body.box).toBe(1);
      expect(Date.parse(forgot.body.dueAt as string) - Date.now()).toBeGreaterThan(DAY_MS - 5000);

      await testPrisma().card.update({ where: { id: cardId }, data: { box: 5 } });
      const top = await review(accessToken, { cardId, remembered: true });
      expect(top.body.box).toBe(5);
      expect(Date.parse(top.body.dueAt as string) - Date.now()).toBeGreaterThan(16 * DAY_MS - 5000);
    });

    it('uses the learner’s interval override from users.settings (Principle VII)', async () => {
      const { userId, accessToken, vocabId } = await setup();
      await testPrisma().user.update({ where: { id: userId }, data: { settings: { leitner: { intervalsDays: [1, 3, 7, 14, 30] } } } });
      const saved = await save(accessToken, { vocabItemId: vocabId('take a break') });
      const res = await review(accessToken, { cardId: saved.body.card.id, remembered: true });
      expect(res.body.box).toBe(2);
      expect(Date.parse(res.body.dueAt as string) - Date.now()).toBeGreaterThan(3 * DAY_MS - 5000);
      expect(Date.parse(res.body.dueAt as string) - Date.now()).toBeLessThan(3 * DAY_MS + 5000);
    });

    it('lists due cards of the learner only, the earliest due first', async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      const a = await save(owner.accessToken, { vocabItemId: owner.vocabId('a lot of') });
      const b = await save(owner.accessToken, { vocabItemId: owner.vocabId('take a break') });
      const c = await save(owner.accessToken, { vocabItemId: owner.vocabId('picked up') });
      await save(other.accessToken, { vocabItemId: other.vocabId('take a break') });
      await testPrisma().card.update({ where: { id: b.body.card.id }, data: { dueAt: new Date(Date.now() - DAY_MS) } });
      await testPrisma().card.update({ where: { id: c.body.card.id }, data: { dueAt: new Date(Date.now() + DAY_MS) } });

      const res = await due(owner.accessToken);
      expect(res.body.map((x: { id: string }) => x.id)).toEqual([b.body.card.id, a.body.card.id]);
    });

    it('404 for an unknown card or a card of another learner; 400 for an invalid body', async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      const saved = await save(owner.accessToken, { vocabItemId: owner.vocabId('a lot of') });
      expect((await review(other.accessToken, { cardId: saved.body.card.id, remembered: true })).status).toBe(404);
      expect((await review(owner.accessToken, { cardId: uuidv7(), remembered: true })).status).toBe(404);
      expect((await review(owner.accessToken, { cardId: saved.body.card.id })).status).toBe(400);
      expect((await review(owner.accessToken, { cardId: saved.body.card.id, remembered: 'yes' })).status).toBe(400);
      expect(await testPrisma().review.count()).toBe(0);
    });
  });

  describe('spec 002 US4: audio lessons', () => {
    it('an entry from an audio sentence returns the source videoId and segmentId; the lesson opens at that sentence', async () => {
      const { accessToken, videoId, segmentIds, vocabId } = await setup();
      // the fixture lesson as an audio lesson (no YouTube id)
      await testPrisma().video.update({
        where: { id: videoId },
        data: {
          source: 'audio',
          youtubeId: null,
          audioSha256: 'c'.repeat(64),
          audioKey: 'audio/0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b60.m4a',
          title: 'My recording',
        },
      });

      const saved = await save(accessToken, { vocabItemId: vocabId('take a break') });
      expect(saved.status).toBe(201);
      expectMatchesContract(saved, 'POST', '/notebook');
      expect(saved.body).toMatchObject({ videoId, segmentId: segmentIds[8], videoTitle: 'My recording' });

      const listed = await list(accessToken);
      expect(listed.body).toEqual([expect.objectContaining({ videoId, segmentId: segmentIds[8] })]);
      const cards = await due(accessToken);
      expect(cards.body[0]).toMatchObject({ sentenceText: "Let's take a break and grab a coffee." });

      const lesson = await http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth(accessToken));
      expect(lesson.status).toBe(200);
      expect(lesson.body.video).toMatchObject({ id: videoId, source: 'audio', youtubeId: null });
      const sentence = (lesson.body.segments as Array<{ id: string; idx: number }>).find((x) => x.id === segmentIds[8]);
      expect(sentence?.idx).toBe(8);
    });
  });
});
