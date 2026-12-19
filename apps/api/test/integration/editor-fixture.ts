import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson, type SeededFixture } from '../../prisma/seed-fixture-lesson';
import { libraryAccountIdForTest, loginAs } from './setup';

/**
 * Shared helpers of the lesson editor tests (spec 005 US2). The fixture lesson has 10 sentences
 * (0.5 s – 31.2 s, duration 32.2 s); its words are in `words.data` with scores 0.95 (0.3 for the
 * low-confidence ones).
 */

export interface EditorWordDto {
  w: string;
  start: number;
  end: number;
  score: number | null;
}

export interface EditorSentenceDto {
  id: string;
  idx: number;
  start: number;
  end: number;
  words: EditorWordDto[];
  translationPending: boolean;
  openReports: number;
}

export interface SentenceIn {
  id?: string;
  start: number;
  end: number;
  words: EditorWordDto[];
}

export const auth = (token: string): string => `Bearer ${token}`;

/** A library lesson (ready, not removed) made from the fixture. */
export async function seedLibraryLesson(prisma: PrismaClient): Promise<SeededFixture> {
  const lesson = await seedFixtureLesson(prisma, await libraryAccountIdForTest(prisma));
  await prisma.video.update({ where: { id: lesson.videoId }, data: { origin: 'admin_link' } });
  return lesson;
}

/** Signs in a learner with the moderator role (set directly; the admin route is tested in US1). */
export async function moderator(
  app: INestApplication,
  prisma: PrismaClient,
  email = 'mod@example.com',
  displayName: string | null = null,
): Promise<{ userId: string; accessToken: string }> {
  const me = await loginAs(app, email);
  await prisma.user.update({ where: { id: me.userId }, data: { isModerator: true, displayName } });
  return me;
}

export function getLesson(app: INestApplication, token: string, videoId: string) {
  return request(app.getHttpServer()).get(`/api/moderation/lessons/${videoId}`).set('Authorization', auth(token));
}

export function saveTimeline(app: INestApplication, token: string, videoId: string, body: unknown) {
  return request(app.getHttpServer())
    .put(`/api/moderation/lessons/${videoId}/timeline`)
    .set('Authorization', auth(token))
    .send(body as object);
}

export function getHistory(app: INestApplication, token: string, videoId: string) {
  return request(app.getHttpServer()).get(`/api/moderation/lessons/${videoId}/history`).set('Authorization', auth(token));
}

/** The editor's sentences as a save body list (ids kept). */
export function asInput(sentences: readonly EditorSentenceDto[]): SentenceIn[] {
  return sentences.map(({ id, start, end, words }) => ({ id, start, end, words: words.map((w) => ({ ...w })) }));
}

/** Replaces sentence `idx` of a lesson by an editor-written row (as a save would), retiring the old one. */
export async function replaceSentence(
  prisma: PrismaClient,
  videoId: string,
  idx: number,
  words: EditorWordDto[],
): Promise<{ retiredId: string; newId: string }> {
  const old = await prisma.segment.findFirstOrThrow({ where: { videoId, idx, retiredAt: null } });
  await prisma.segment.update({ where: { id: old.id }, data: { retiredAt: new Date() } });
  const newId = uuidv7();
  await prisma.segment.create({
    data: {
      id: newId,
      videoId,
      idx,
      start: old.start,
      end: old.end,
      text: words.map((w) => w.w).join(' '),
      wordFrom: old.wordFrom,
      wordTo: old.wordTo,
      speechRate: old.speechRate,
      timelineVersion: 1,
      words: words as unknown as object,
      enrichPending: true,
    },
  });
  return { retiredId: old.id, newId };
}
