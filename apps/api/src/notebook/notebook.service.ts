import { vocabStillMatches } from '@dictation/grading';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { CLOCK, type Clock } from '../common/time/clock';
import { userTimeZone } from '../common/time/local-day';
import { addDailyActivity } from '../streak/daily-activity';
import { leitnerIntervals, newCard, scheduleReview } from './leitner';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SaveInput = { vocabItemId: string; note?: string } | { segmentId: string; text: string; note?: string };

export interface CardDto {
  id: string;
  box: number;
  dueAt: string;
  front: string;
  meaningEn: string | null;
  meaningVi: string | null;
  sentenceText: string;
}

export interface NotebookEntryDto {
  id: string;
  vocabItemId: string | null;
  segmentId: string;
  videoId: string;
  videoTitle: string | null;
  text: string;
  note: string | null;
  meaningEn: string | null;
  meaningVi: string | null;
  sentenceText: string;
  createdAt: string;
  card: { id: string; box: number; dueAt: string };
  /** spec 004 FR-009: the source lesson was removed or is no longer readable ("This lesson was removed.") */
  sourceRemoved: boolean;
}

/** What every entry read needs: meanings through the item, the sentence, the video title, the card. */
const ENTRY_SELECT = {
  id: true,
  vocabItemId: true,
  segmentId: true,
  text: true,
  note: true,
  meaningEn: true,
  meaningVi: true,
  createdAt: true,
  vocabItem: { select: { meaningEn: true, meaningVi: true } },
  segment: { select: { text: true, editedText: true, videoId: true, video: { select: { title: true } } } },
  card: { select: { id: true, box: true, dueAt: true } },
} satisfies Prisma.NotebookEntrySelect;

type EntryRow = Prisma.NotebookEntryGetPayload<{ select: typeof ENTRY_SELECT }>;

const notFound = (what: 'vocab_item' | 'segment' | 'card', detail: string) =>
  new ProblemException(404, { code: `${what}_not_found`, detail });

/**
 * Notebook, flashcards and reviews (F-24..F-27, FR-053, FR-054). Every query is scoped by the
 * signed-in learner (Principle III): entries by `user_id`; vocabulary items and sentences
 * through their video's `user_id`; cards through their entry's `user_id`.
 */
@Injectable()
export class NotebookService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Saves an item or a manual phrase with a new card in box 1. `created` is false when it was already saved. */
  async save(userId: string, input: SaveInput): Promise<{ entry: NotebookEntryDto; created: boolean }> {
    requireUserId(userId);
    return 'vocabItemId' in input ? this.saveVocabItem(userId, input) : this.savePhrase(userId, input);
  }

  async list(userId: string): Promise<NotebookEntryDto[]> {
    const rows = await this.prisma.notebookEntry.findMany({
      where: { userId: requireUserId(userId) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: ENTRY_SELECT,
    });
    const readable = await this.readableVideoIds(
      userId,
      rows.map((r) => r.segment.videoId),
    );
    return rows.map((r) => toEntryDto(r, !readable.has(r.segment.videoId)));
  }

  /**
   * spec 004 FR-009 (research R3): of these lessons, the ones the learner may still read. An entry
   * of any other lesson (removed, returned to its learner, library access off) keeps its text and
   * shows `sourceRemoved: true`.
   */
  private async readableVideoIds(userId: string, videoIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(videoIds)];
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.video.findMany({
      where: { AND: [{ id: { in: ids } }, await this.readable(userId)] },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Cards due now, the earliest due first (F-26). */
  async dueCards(userId: string): Promise<CardDto[]> {
    const cards = await this.prisma.card.findMany({
      where: { dueAt: { lte: new Date() }, entry: { userId: requireUserId(userId) } },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      select: { id: true, box: true, dueAt: true, entry: { select: ENTRY_SELECT } },
    });
    return cards.map((c) => toCardDto(c, c.entry));
  }

  /** Remember / Forget (F-26). The card row is locked so two quick answers are applied one after the other. */
  async review(userId: string, cardId: string, remembered: boolean): Promise<CardDto> {
    requireUserId(userId);
    if (!UUID.test(cardId)) throw notFound('card', 'Card not found');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { settings: true, timezone: true } });
    const intervals = leitnerIntervals(user.settings, this.config.defaults);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ box: number }>>`
        SELECT c.box FROM cards c JOIN notebook_entries e ON e.id = c.entry_id
        WHERE c.id = ${cardId}::uuid AND e.user_id = ${userId}::uuid
        FOR UPDATE OF c`;
      if (!locked[0]) throw notFound('card', 'Card not found');
      const reviewedAt = new Date();
      const next = scheduleReview(locked[0].box, remembered, reviewedAt, intervals);
      await tx.review.create({ data: { id: uuidv7(), cardId, remembered, reviewedAt } });
      await addDailyActivity(
        tx,
        userId,
        { cardsReviewed: 1 },
        {
          now: this.clock.now(),
          timeZone: userTimeZone(user.timezone, this.config.quota.timeZone),
          streak: this.config.defaults.streak,
        },
      );
      const card = await tx.card.update({
        where: { id: cardId },
        data: { box: next.box, dueAt: next.dueAt },
        select: { id: true, box: true, dueAt: true, entry: { select: ENTRY_SELECT } },
      });
      return toCardDto(card, card.entry);
    });
  }

  /** Lessons the learner may read (spec 004 research R2): own and readable library lessons. */
  private async readable(userId: string): Promise<Prisma.VideoWhereInput> {
    return readableVideoWhere(await loadViewer(this.prisma, userId), this.config);
  }

  private async saveVocabItem(
    userId: string,
    input: { vocabItemId: string; note?: string },
  ): Promise<{ entry: NotebookEntryDto; created: boolean }> {
    const item = UUID.test(input.vocabItemId)
      ? await this.prisma.vocabItem.findFirst({
          where: { id: input.vocabItemId, segment: { video: await this.readable(userId) } },
          select: { id: true, text: true, segmentId: true, meaningEn: true, meaningVi: true },
        })
      : null;
    if (!item) throw notFound('vocab_item', 'Vocabulary item not found');

    const existing = await this.prisma.notebookEntry.findFirst({
      where: { userId, vocabItemId: item.id },
      select: ENTRY_SELECT,
    });
    if (existing) return { entry: toEntryDto(existing), created: false };
    try {
      const entry = await this.create(userId, {
        vocabItemId: item.id,
        segmentId: item.segmentId,
        text: item.text,
        note: input.note,
        meaningEn: item.meaningEn,
        meaningVi: item.meaningVi,
      });
      return { entry, created: true };
    } catch (err) {
      // a parallel save of the same item won the race on unique (user_id, vocab_item_id)
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      const row = await this.prisma.notebookEntry.findFirstOrThrow({
        where: { userId, vocabItemId: item.id },
        select: ENTRY_SELECT,
      });
      return { entry: toEntryDto(row), created: false };
    }
  }

  private async savePhrase(
    userId: string,
    input: { segmentId: string; text: string; note?: string },
  ): Promise<{ entry: NotebookEntryDto; created: boolean }> {
    const segment = UUID.test(input.segmentId)
      ? await this.prisma.segment.findFirst({
          where: { id: input.segmentId, video: await this.readable(userId) },
          select: { id: true, text: true, editedText: true },
        })
      : null;
    if (!segment) throw notFound('segment', 'Sentence not found');

    const text = input.text.trim().replace(/\s+/gu, ' ');
    if (!vocabStillMatches(text, segment.editedText ?? segment.text)) {
      throw new ProblemException(422, {
        code: 'phrase_not_in_sentence',
        detail: 'The words of the phrase are not in the sentence',
      });
    }
    const key = text.toLowerCase();
    const same = await this.prisma.notebookEntry.findMany({
      where: { userId, segmentId: segment.id, vocabItemId: null },
      select: ENTRY_SELECT,
    });
    const existing = same.find((e) => e.text.toLowerCase() === key);
    if (existing) return { entry: toEntryDto(existing), created: false };
    const entry = await this.create(userId, { vocabItemId: null, segmentId: segment.id, text, note: input.note });
    return { entry, created: true };
  }

  private async create(
    userId: string,
    data: {
      vocabItemId: string | null;
      segmentId: string;
      text: string;
      note?: string;
      meaningEn?: string | null;
      meaningVi?: string | null;
    },
  ): Promise<NotebookEntryDto> {
    const entryId = uuidv7();
    const card = newCard(new Date());
    const row = await this.prisma.notebookEntry.create({
      data: {
        id: entryId,
        userId,
        vocabItemId: data.vocabItemId,
        segmentId: data.segmentId,
        text: data.text,
        note: data.note?.trim() || null,
        meaningEn: data.meaningEn ?? null,
        meaningVi: data.meaningVi ?? null,
        card: { create: { id: uuidv7(), box: card.box, dueAt: card.dueAt } },
      },
      select: ENTRY_SELECT,
    });
    return toEntryDto(row);
  }
}

/**
 * `sourceRemoved` defaults to false: saving needs a readable lesson, so only `list` can find
 * entries whose lesson is gone.
 */
function toEntryDto(e: EntryRow, sourceRemoved = false): NotebookEntryDto {
  if (!e.card) throw new Error(`Notebook entry ${e.id} has no card`);
  return {
    sourceRemoved,
    id: e.id,
    vocabItemId: e.vocabItemId,
    segmentId: e.segmentId,
    videoId: e.segment.videoId,
    videoTitle: e.segment.video.title,
    text: e.text,
    note: e.note,
    meaningEn: e.meaningEn ?? e.vocabItem?.meaningEn ?? null,
    meaningVi: e.meaningVi ?? e.vocabItem?.meaningVi ?? null,
    sentenceText: e.segment.editedText ?? e.segment.text,
    createdAt: e.createdAt.toISOString(),
    card: { id: e.card.id, box: e.card.box, dueAt: e.card.dueAt.toISOString() },
  };
}

function toCardDto(c: { id: string; box: number; dueAt: Date }, e: EntryRow): CardDto {
  return {
    id: c.id,
    box: c.box,
    dueAt: c.dueAt.toISOString(),
    front: e.text,
    meaningEn: e.meaningEn ?? e.vocabItem?.meaningEn ?? null,
    meaningVi: e.meaningVi ?? e.vocabItem?.meaningVi ?? null,
    sentenceText: e.segment.editedText ?? e.segment.text,
  };
}
