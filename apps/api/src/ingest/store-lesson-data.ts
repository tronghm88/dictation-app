import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { userScoped } from '../common/db/user-scoped';
import type { TranscribeResultIn } from './ingest-payloads';
import { recheckVocabItems } from './vocab-recheck';

const logger = new Logger('storeLessonData');

/**
 * Stores the prepared content of one lesson inside the caller's transaction (Principle VI),
 * shared by YouTube results and audio lessons (spec 002 T018). The `videos` row itself (title,
 * duration, …) is the caller's job. Words are replaced, segments are updated in place by `idx`
 * (ids stay stable; `edited_text` is kept only when the text is unchanged), extra segments are
 * removed, and vocabulary is replaced by the items that pass the re-check (F-22). Notebook
 * entries of replaced items keep their text; their `vocab_item_id` becomes null
 * (FK `ON DELETE SET NULL`).
 *
 * The result must already be validated (`checkTranscribeResult`). `videoId` must belong to
 * `userId` (checked here, Principle III).
 *
 * A lesson whose timeline was saved by the lesson editor (`timeline_version > 0`, spec 005
 * research R3) keeps its sentences, vocabulary and raw words (unedited sentences find their words
 * by `word_from/word_to` positions in `words.data`, research R4): nothing is stored here (the
 * caller still updates the `videos` row) and a warning names the lesson id only, so a re-run never
 * overwrites a moderator's work.
 */
export async function storeLessonData(
  tx: Prisma.TransactionClient,
  userId: string,
  videoId: string,
  r: TranscribeResultIn,
): Promise<void> {
  const video = await userScoped(tx.video, userId).findFirst({ where: { id: videoId }, select: { timelineVersion: true } });
  if (!video) throw new Error(`Lesson ${videoId} does not belong to the given account`);

  if (video.timelineVersion > 0) {
    logger.warn(
      `Lesson ${videoId} has an edited timeline (version ${video.timelineVersion}); words, sentences and vocabulary were not replaced`,
    );
    return;
  }
  const words = r.words as unknown as Prisma.InputJsonValue;
  await tx.videoWords.upsert({ where: { videoId }, create: { videoId, data: words }, update: { data: words } });

  await tx.vocabItem.deleteMany({ where: { segment: { videoId } } });
  await tx.segment.deleteMany({ where: { videoId, idx: { notIn: r.segments.map((s) => s.idx) } } });
  const existing = new Map(
    (await tx.segment.findMany({ where: { videoId }, select: { id: true, idx: true, text: true, editedText: true } })).map(
      (s) => [s.idx, s],
    ),
  );

  const segmentIds = new Map<number, string>();
  const toCreate: Prisma.SegmentCreateManyInput[] = [];
  for (const s of r.segments) {
    const fields = {
      start: s.start,
      end: s.end,
      text: s.text,
      translationVi: s.translationVi ?? null,
      wordFrom: s.wordFrom,
      wordTo: s.wordTo,
      speechRate: s.speechRate,
      lowConfidenceWordIdx: s.lowConfidenceWordIdx ?? [],
      properNouns: s.properNouns ?? [],
    };
    const old = existing.get(s.idx);
    if (old) {
      segmentIds.set(s.idx, old.id);
      await tx.segment.update({
        where: { id: old.id },
        data: { ...fields, editedText: old.text === s.text ? old.editedText : null },
      });
    } else {
      const id = uuidv7();
      segmentIds.set(s.idx, id);
      toCreate.push({ id, videoId, idx: s.idx, ...fields });
    }
  }
  if (toCreate.length) await tx.segment.createMany({ data: toCreate });

  const vocab = recheckVocabItems(r);
  if (vocab.length === 0) return;
  // word_range is int4range (no Prisma type): one INSERT … SELECT FROM unnest(...).
  const col = <T>(f: (v: (typeof vocab)[number]) => T): T[] => vocab.map(f);
  await tx.$executeRaw`
    INSERT INTO vocab_items (id, segment_id, type, text, lemma, word_range, pos, meaning_en, meaning_vi, cefr)
    SELECT u.id, u.segment_id, u.type::vocab_type, u.text, u.lemma, int4range(u.wf, u.wt, '[]'), u.pos,
           u.meaning_en, u.meaning_vi, u.cefr::cefr
    FROM unnest(
      ${col(() => uuidv7())}::uuid[], ${col((v) => segmentIds.get(v.segmentIdx)!)}::uuid[], ${col((v) => v.type)}::text[],
      ${col((v) => v.text)}::text[], ${col((v) => v.lemma)}::text[], ${col((v) => v.wordFrom)}::int[],
      ${col((v) => v.wordTo)}::int[], ${col((v) => v.pos)}::text[], ${col((v) => v.meaningEn)}::text[],
      ${col((v) => v.meaningVi)}::text[], ${col((v) => v.cefr ?? null)}::text[]
    ) AS u(id, segment_id, type, text, lemma, wf, wt, pos, meaning_en, meaning_vi, cefr)`;
}
