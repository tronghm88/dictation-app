import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T063 (US2): PATCH /segments/{id} (F-16, FR-030, FR-030a) and POST /segments/{id}/report (F-15, H-09).
describe('segments: correction and report (US2)', () => {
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

  const auth = (token: string) => `Bearer ${token}`;
  const correct = (token: string, id: string, body: unknown) =>
    http().patch(`/api/segments/${id}`).set('Authorization', auth(token)).send(body as object);
  const report = (token: string, id: string, body: unknown) =>
    http().post(`/api/segments/${id}/report`).set('Authorization', auth(token)).send(body as object);

  async function setup(email = 'owner@example.com') {
    const { userId, accessToken } = await loginAs(app, email);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    return { userId, accessToken, videoId, segmentIds };
  }

  describe('PATCH /api/segments/{id}', () => {
    it('200: stores a correction with a different number of words and returns the segment with recomputed vocabulary', async () => {
      const { accessToken, videoId, segmentIds } = await setup();
      const editedText = 'She lifted the small box on her long way to the old station.';
      const res = await correct(accessToken, segmentIds[3]!, { editedText });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PATCH', '/segments/{id}');
      expect(res.body).toMatchObject({
        id: segmentIds[3],
        idx: 3,
        text: 'She picked it up on her way to the station.',
        editedText,
        vocab: [],
      });
      expect(res.body).not.toHaveProperty('wordFrom');

      const row = await testPrisma().segment.findUniqueOrThrow({ where: { id: segmentIds[3]! } });
      expect(row.editedText).toBe(editedText);
      const lesson = await http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth(accessToken));
      expect(lesson.body.segments[3]).toMatchObject({ editedText, vocab: [] });
    });

    it('keeps vocabulary that still matches; a one-word correction is allowed', async () => {
      const { accessToken, segmentIds } = await setup();
      const kept = await correct(accessToken, segmentIds[8]!, { editedText: "Let's all take a short break." });
      // "take a break" tokens still appear in order
      expect(kept.body.vocab).toEqual([expect.objectContaining({ text: 'take a break', wordFrom: 1, wordTo: 3 })]);

      const one = await correct(accessToken, segmentIds[9]!, { editedText: 'Goodbye.' });
      expect(one.status).toBe(200);
      expect(one.body.editedText).toBe('Goodbye.');
    });

    it('null removes the correction and brings the vocabulary back', async () => {
      const { accessToken, segmentIds } = await setup();
      await correct(accessToken, segmentIds[3]!, { editedText: 'Something else entirely.' }).expect(200);
      const res = await correct(accessToken, segmentIds[3]!, { editedText: null });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PATCH', '/segments/{id}');
      expect(res.body.editedText).toBeNull();
      expect(res.body.vocab).toEqual([expect.objectContaining({ text: 'picked up' })]);
      expect((await testPrisma().segment.findUniqueOrThrow({ where: { id: segmentIds[3]! } })).editedText).toBeNull();
    });

    it("changes only the learner's own copy: another learner's copy of the same video stays unchanged (FR-030)", async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      await correct(owner.accessToken, owner.segmentIds[1]!, { editedText: 'Professor Whitmore teaches history.' }).expect(200);

      const otherLesson = await http().get(`/api/videos/${other.videoId}/lesson`).set('Authorization', auth(other.accessToken));
      expect(otherLesson.body.segments[1].editedText).toBeNull();
    });

    it("404 for another learner's segment; the segment is unchanged", async () => {
      const owner = await setup();
      const other = await loginAs(app, 'other@example.com');
      const res = await correct(other.accessToken, owner.segmentIds[1]!, { editedText: 'hacked' });
      expect(res.status).toBe(404);
      expect((await testPrisma().segment.findUniqueOrThrow({ where: { id: owner.segmentIds[1]! } })).editedText).toBeNull();
      expect((await correct(other.accessToken, uuidv7(), { editedText: 'x' })).status).toBe(404);
      expect((await correct(other.accessToken, 'not-a-uuid', { editedText: 'x' })).status).toBe(404);
    });

    it('400 for a missing field, an empty correction or one longer than 1000 characters', async () => {
      const { accessToken, segmentIds } = await setup();
      expect((await correct(accessToken, segmentIds[0]!, {})).status).toBe(400);
      expect((await correct(accessToken, segmentIds[0]!, { editedText: '   ' })).status).toBe(400);
      expect((await correct(accessToken, segmentIds[0]!, { editedText: '!!!' })).status).toBe(400);
      expect((await correct(accessToken, segmentIds[0]!, { editedText: 'a'.repeat(1001) })).status).toBe(400);
      expect((await testPrisma().segment.findUniqueOrThrow({ where: { id: segmentIds[0]! } })).editedText).toBeNull();
    });
  });

  describe('POST /api/segments/{id}/report', () => {
    it('204: records a wrong-answer report with a note, and a wrong proper-noun report without one', async () => {
      const { userId, accessToken, segmentIds } = await setup();
      const a = await report(accessToken, segmentIds[1]!, { kind: 'wrong_answer', note: 'The name is Whitmore' });
      expect(a.status).toBe(204);
      const b = await report(accessToken, segmentIds[1]!, { kind: 'wrong_proper_noun' });
      expect(b.status).toBe(204);

      const rows = await testPrisma().segmentReport.findMany({ orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => [r.userId, r.segmentId, r.kind, r.note])).toEqual(
        expect.arrayContaining([
          [userId, segmentIds[1], 'wrong_answer', 'The name is Whitmore'],
          [userId, segmentIds[1], 'wrong_proper_noun', null],
        ]),
      );
      // spec 005 data-model §5: the lesson and the sentence at report time are stored
      const segment = await testPrisma().segment.findUniqueOrThrow({ where: { id: segmentIds[1]! } });
      for (const r of rows) {
        expect(r).toMatchObject({ status: 'open', videoId: segment.videoId, snapshotText: segment.text });
        expect(r.snapshotStart).toBeCloseTo(segment.start, 5);
        expect(r.snapshotEnd).toBeCloseTo(segment.end, 5);
      }
    });

    it('400 for an unknown kind or a note longer than 500 characters', async () => {
      const { accessToken, segmentIds } = await setup();
      expect((await report(accessToken, segmentIds[1]!, { kind: 'typo' })).status).toBe(400);
      expect((await report(accessToken, segmentIds[1]!, {})).status).toBe(400);
      expect((await report(accessToken, segmentIds[1]!, { kind: 'wrong_answer', note: 'x'.repeat(501) })).status).toBe(400);
      expect(await testPrisma().segmentReport.count()).toBe(0);
    });

    it("404 for another learner's segment", async () => {
      const owner = await setup();
      const other = await loginAs(app, 'other@example.com');
      expect((await report(other.accessToken, owner.segmentIds[1]!, { kind: 'wrong_answer' })).status).toBe(404);
      expect(await testPrisma().segmentReport.count()).toBe(0);
    });
  });
});
