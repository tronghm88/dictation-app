/**
 * Saves a whole timeline in one transaction (spec 005 FR-023 to FR-028, research R3, R6, R7, R11,
 * data-model §3, §6). Steps, all or nothing (SC-003):
 *
 * 1. `SELECT … FOR UPDATE` on the lesson; not a ready, not removed library lesson → `404`;
 *    `timeline_version <> baseVersion` → `409 timeline_conflict` (FR-026).
 * 2. Scores come from the stored words only: a word whose text and times match a stored word of the
 *    lesson keeps that word's score, any other word gets `score = null` (changed or added word).
 * 3. `validateTimeline` plus the word rules the package leaves to the caller (no whitespace, not
 *    only punctuation for a changed word) → `422 invalid_timeline`.
 * 4. `diffTimelines` against the active rows: unchanged rows keep id and attempts (FR-029), only
 *    `idx` moves; changed and removed rows get `retired_at` (never deleted); new rows are inserted
 *    with the derived fields of data-model §3 and `enrich_pending`. `idx` is rewritten 0..n-1 in two
 *    steps (kept rows go to negative numbers first) because of the partial unique index.
 * 5. Version 0 (the original timeline) is stored at the first save; a `timeline_versions` row,
 *    `videos.timeline_*`, the coalesced `enrich_sentences` job and the audit row.
 *
 * A restore (admin only, FR-027, research R11) is the same save whose desired list is the stored
 * snapshot of an earlier version: same lock, version check and validation; the new version row
 * has `restored_from` and the audit row is `timeline_restore`.
 */
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  diffTimelines,
  type DiffSummary,
  ms,
  type Sentence,
  type TimelineProblem,
  validateTimeline,
  type Word,
  wordProblem,
} from '@dictation/timeline';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { activeSegmentWhere } from '../common/db/active-segments';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { queueEnrichJob } from '../jobs/enrich-queue';
import { editorSentences, lessonNotFound, rawWords, saverLabels, UUID, wordsOf } from './editor-data';
import type { EditorActor, TimelineSaveIn, TimelineSaveResultDto } from './editor-types';

/** A save holds up to 2,000 sentences and 20,000 words (research R6). */
const SAVE_TX_TIMEOUT_MS = 60_000;
/** When a lesson has no stored length, the media-end check cannot fail. */
const UNKNOWN_DURATION_S = 1e7;

type Tx = Prisma.TransactionClient;

/** A stored active sentence (the "before" side of the diff). */
interface StoredSentence extends Sentence {
  id: string;
  properNouns: string[];
}

/** What to save: the list with its scores set, and extra trusted words for the word rules (a restore's snapshot). */
interface DesiredList {
  sentences: Sentence[];
  known: readonly Sentence[];
}

/** A new row to insert. */
export interface NewSentenceRow {
  id: string;
  idx: number;
  sentence: Sentence;
}

interface LockedLesson {
  id: string;
  userId: string;
  durationS: number | null;
  timelineVersion: number;
  timelineSavedAt: Date | null;
  timelineSavedByAdminId: string | null;
  timelineSavedByUserId: string | null;
  removedAt: Date | null;
  status: string;
}

const wordKey = (w: Pick<Word, 'w' | 'start' | 'end'>): string => `${w.w}\u0000${ms(w.start)}\u0000${ms(w.end)}`;

/** Letters and digits of a word, without leading/trailing punctuation ("Oxford." → "Oxford"). */
const bare = (w: string): string => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);

@Injectable()
export class TimelineWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `PUT {base}/timeline`: `body.sentences` is the desired list. */
  save(actor: EditorActor, videoId: string, body: TimelineSaveIn): Promise<TimelineSaveResultDto> {
    return this.write(actor, videoId, body.baseVersion, null, (before) =>
      Promise.resolve({ sentences: withStoredScores(body.sentences, before), known: [] }),
    );
  }

  /**
   * `POST /admin/library/{videoId}/editor/restore`: the snapshot of `version` becomes the desired
   * list. Unknown version → `404 not_found`. The snapshot was written by an earlier save, so its
   * word scores are kept (they are not client input).
   */
  restore(actor: EditorActor, videoId: string, baseVersion: number, version: number): Promise<TimelineSaveResultDto> {
    return this.write(actor, videoId, baseVersion, version, async (before, tx) => {
      const row = await tx.timelineVersion.findUnique({
        where: { videoId_version: { videoId, version } },
        select: { snapshot: true },
      });
      if (!row) throw new ProblemException(404, { code: 'not_found', detail: 'This version does not exist.' });
      const snapshot = snapshotSentences(row.snapshot);
      return { sentences: withStoredScores(snapshot, before, snapshot), known: snapshot };
    });
  }

  /**
   * The save steps of the file comment. `desired` gives the list to save (scores already set)
   * and, for a restore, extra trusted words for the word rules.
   */
  private async write(
    actor: EditorActor,
    videoId: string,
    baseVersion: number,
    restoredFrom: number | null,
    desired: (before: readonly StoredSentence[], tx: Tx) => Promise<DesiredList>,
  ): Promise<TimelineSaveResultDto> {
    if (!UUID.test(videoId)) throw lessonNotFound();
    const libraryId = await libraryAccountId(this.prisma);
    return this.prisma.$transaction(
      async (tx) => {
        const lesson = await this.lockLesson(tx, videoId);
        if (!lesson || lesson.userId !== libraryId || lesson.removedAt !== null || lesson.status !== 'ready') {
          throw lessonNotFound();
        }
        if (lesson.timelineVersion !== baseVersion) await this.conflict(tx, lesson, actor);

        const before = await this.storedSentences(tx, videoId);
        const { sentences: after, known } = await desired(before, tx);
        const problems = [
          ...validateTimeline(after, lesson.durationS ?? UNKNOWN_DURATION_S),
          ...wordRuleProblems(after, [...before, ...known]),
        ];
        if (problems.length > 0) throw invalidTimeline(problems);

        const diff = diffTimelines(before, after);
        const version = lesson.timelineVersion + 1;
        if (lesson.timelineVersion === 0) await this.storeOriginal(tx, videoId, before);

        const retiredIds = diff.retired.map((i) => before[i]!.id);
        await this.retireRows(tx, retiredIds);
        const kept: Array<{ id: string; idx: number }> = [];
        const added: NewSentenceRow[] = [];
        diff.after.forEach((entry, idx) => {
          if (entry.status === 'unchanged') kept.push({ id: before[entry.beforeIndex!]!.id, idx });
          else added.push({ id: uuidv7(), idx, sentence: after[idx]! });
        });
        await this.parkKeptRows(tx, videoId, kept);
        await this.insertSentences(tx, videoId, version, added, before);
        await tx.$executeRaw`
          UPDATE segments SET idx = -idx - 1
          WHERE video_id = ${videoId}::uuid AND retired_at IS NULL AND idx < 0`;

        await tx.timelineVersion.create({
          data: {
            id: uuidv7(),
            videoId,
            version,
            savedByAdminId: actor.kind === 'admin' ? actor.adminId : null,
            savedByUserId: actor.kind === 'moderator' ? actor.userId : null,
            restoredFrom,
            summary: summaryJson(diff.summary),
            sentencesBefore: before.length,
            sentencesAfter: after.length,
            snapshot: snapshotJson(after),
          },
        });
        await tx.video.update({
          where: { id: videoId },
          data: {
            timelineVersion: version,
            timelineSavedAt: new Date(),
            timelineSavedByAdminId: actor.kind === 'admin' ? actor.adminId : null,
            timelineSavedByUserId: actor.kind === 'moderator' ? actor.userId : null,
          },
        });
        if (added.length > 0) await queueEnrichJob(tx, lesson.userId, videoId);
        await this.audit.record(
          {
            kind: restoredFrom === null ? 'timeline_save' : 'timeline_restore',
            outcome: 'success',
            ...(actor.kind === 'admin' ? { adminId: actor.adminId } : { actorUserId: actor.userId }),
            ip: actor.ip,
            detail:
              restoredFrom === null
                ? auditDetail.timelineSave(videoId, lesson.timelineVersion, version, diff.summary)
                : auditDetail.timelineRestore(videoId, lesson.timelineVersion, version, diff.summary, restoredFrom),
          },
          tx,
        );
        return { version, summary: diff.summary, sentences: await editorSentences(tx, videoId) };
      },
      { timeout: SAVE_TX_TIMEOUT_MS },
    );
  }

  private async lockLesson(tx: Tx, videoId: string): Promise<LockedLesson | undefined> {
    const rows = await tx.$queryRaw<LockedLesson[]>`
      SELECT id::text, user_id::text AS "userId", duration_s AS "durationS", timeline_version AS "timelineVersion",
             timeline_saved_at AS "timelineSavedAt", timeline_saved_by_admin_id::text AS "timelineSavedByAdminId",
             timeline_saved_by_user_id::text AS "timelineSavedByUserId", removed_at AS "removedAt", status::text
      FROM videos WHERE id = ${videoId}::uuid FOR UPDATE`;
    return rows[0];
  }

  /** `409 timeline_conflict { savedAt, savedBy }` (FR-026); nothing is written. */
  private async conflict(tx: Tx, lesson: LockedLesson, actor: EditorActor): Promise<never> {
    const saver = { adminId: lesson.timelineSavedByAdminId, userId: lesson.timelineSavedByUserId };
    const label = await saverLabels(tx, [saver], actor.kind);
    throw new ProblemException(409, {
      code: 'timeline_conflict',
      detail: 'This lesson was changed by someone else since you opened it.',
      savedAt: (lesson.timelineSavedAt ?? new Date()).toISOString(),
      savedBy: label(saver) ?? 'Admin',
    });
  }

  /** The active sentences with their words (research R4), in `idx` order. */
  private async storedSentences(tx: Tx, videoId: string): Promise<StoredSentence[]> {
    const [rows, words] = await Promise.all([
      tx.segment.findMany({
        where: { videoId, ...activeSegmentWhere },
        orderBy: { idx: 'asc' },
        select: { id: true, start: true, end: true, words: true, wordFrom: true, wordTo: true, properNouns: true },
      }),
      tx.videoWords.findUnique({ where: { videoId }, select: { data: true } }),
    ]);
    const raw = rawWords(words?.data);
    return rows.map((r) => ({ id: r.id, start: r.start, end: r.end, words: wordsOf(r, raw), properNouns: r.properNouns }));
  }

  /** Version 0 = the timeline before the first save (research R11; read by the lazy remap, R8). */
  private async storeOriginal(tx: Tx, videoId: string, before: readonly StoredSentence[]): Promise<void> {
    const zero: DiffSummary = {
      unchanged: before.length,
      changed: 0,
      added: 0,
      retired: 0,
      splits: 0,
      merges: 0,
      deletes: 0,
      wordEdits: 0,
    };
    await tx.timelineVersion.create({
      data: {
        id: uuidv7(),
        videoId,
        version: 0,
        summary: summaryJson(zero),
        sentencesBefore: before.length,
        sentencesAfter: before.length,
        snapshot: snapshotJson(before),
      },
    });
  }

  /** Changed and removed sentences are retired, never deleted (research R3). */
  async retireRows(tx: Tx, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.$executeRaw`UPDATE segments SET retired_at = now() WHERE id = ANY(${[...ids]}::uuid[]) AND retired_at IS NULL`;
  }

  /** Step 1 of the idx rewrite: kept rows move to `-(idx + 1)`, so new rows can take their final idx. */
  private async parkKeptRows(tx: Tx, videoId: string, kept: ReadonlyArray<{ id: string; idx: number }>): Promise<void> {
    if (kept.length === 0) return;
    await tx.$executeRaw`
      UPDATE segments AS s SET idx = -u.idx - 1
      FROM unnest(${kept.map((k) => k.id)}::uuid[], ${kept.map((k) => k.idx)}::int[]) AS u(id, idx)
      WHERE s.id = u.id AND s.video_id = ${videoId}::uuid`;
  }

  /** New rows with the derived fields of data-model §3. */
  async insertSentences(
    tx: Tx,
    videoId: string,
    version: number,
    rows: readonly NewSentenceRow[],
    before: readonly StoredSentence[],
  ): Promise<void> {
    if (rows.length === 0) return;
    const raw = rawWords((await tx.videoWords.findUnique({ where: { videoId }, select: { data: true } }))?.data);
    const lowScore = this.config.editor.lowConfidenceScore;
    await tx.segment.createMany({
      data: rows.map(({ id, idx, sentence: s }) => {
        const [wordFrom, wordTo] = rawRange(raw, s);
        return {
          id,
          videoId,
          idx,
          start: s.start,
          end: s.end,
          text: s.words.map((w) => w.w).join(' '),
          editedText: null,
          translationVi: null,
          wordFrom,
          wordTo,
          speechRate: s.words.length / (s.end - s.start),
          lowConfidenceWordIdx: s.words.flatMap((w, i) => (w.score !== null && w.score < lowScore ? [i] : [])),
          properNouns: keptProperNouns(s, before),
          timelineVersion: version,
          words: s.words.map((w) => ({ w: w.w, start: w.start, end: w.end, score: w.score })),
          enrichPending: true,
        } satisfies Prisma.SegmentCreateManyInput;
      }),
    });
  }
}

/**
 * The saved list with scores taken from the stored words only (contracts/editor-api.md: a changed
 * or added word has `score = null`, whatever the client sent). `id` is kept as sent.
 */
function withStoredScores(
  sentences: TimelineSaveIn['sentences'],
  before: readonly StoredSentence[],
  trusted: readonly Sentence[] = [],
): Sentence[] {
  const stored = new Map<string, number | null>();
  for (const s of [...before, ...trusted]) for (const w of s.words) if (!stored.has(wordKey(w))) stored.set(wordKey(w), w.score);
  return sentences.map((s) => ({
    ...(s.id !== undefined ? { id: s.id } : {}),
    start: s.start,
    end: s.end,
    words: s.words.map((w) => ({ w: w.w, start: w.start, end: w.end, score: stored.get(wordKey(w)) ?? null })),
  }));
}

/**
 * Word rules the package does not check on save: no whitespace (the text is the words joined by
 * spaces) for every word, and a changed or added word must have a letter or digit (spec Edge
 * Cases). Reported with the contract code `word_too_long` (contracts/editor-api.md).
 */
function wordRuleProblems(after: readonly Sentence[], before: readonly Sentence[]): TimelineProblem[] {
  const stored = new Set(before.flatMap((s) => s.words.map(wordKey)));
  const problems: TimelineProblem[] = [];
  after.forEach((s, index) =>
    s.words.forEach((w, wordIndex) => {
      const problem = wordProblem(w.w);
      if (problem === 'empty' || problem === 'whitespace') {
        problems.push({ index, code: 'word_too_long', wordIndex, detail: 'A word must not be empty or contain spaces' });
      } else if (problem === 'punctuation_only' && !stored.has(wordKey(w))) {
        problems.push({ index, code: 'word_too_long', wordIndex, detail: 'A word must have a letter or a digit' });
      }
    }),
  );
  return problems;
}

/** `422 invalid_timeline` in the contract shape (`index` 0 for `no_sentences`, no `wordIndex`). */
function invalidTimeline(problems: readonly TimelineProblem[]): ProblemException {
  const sorted = [...problems].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return new ProblemException(422, {
    code: 'invalid_timeline',
    detail: 'The timeline cannot be saved; fix the listed sentences.',
    problems: sorted.map((p) => ({ index: p.index ?? 0, code: p.code, detail: p.detail })),
  });
}

/**
 * `word_from/word_to` of a new row: the raw words that overlap `[start, end]` by time
 * (informative only, research R4). No overlap → the first raw word after the start (or the last).
 */
function rawRange(raw: ReadonlyArray<{ start: number; end: number }>, s: Sentence): [number, number] {
  let from = -1;
  let to = -1;
  raw.forEach((w, i) => {
    if (overlaps(w, s)) {
      if (from < 0) from = i;
      to = i;
    }
  });
  if (from >= 0) return [from, to];
  if (raw.length === 0) return [0, 0];
  const next = raw.findIndex((w) => ms(w.start) >= ms(s.start));
  const at = next >= 0 ? next : raw.length - 1;
  return [at, at];
}

/** Proper nouns of the stored sentences that overlap the new one and are still in its words. */
function keptProperNouns(s: Sentence, before: readonly StoredSentence[]): string[] {
  const tokens = s.words.map((w) => bare(w.w)).filter(Boolean);
  const has = (noun: string): boolean => {
    const parts = noun.split(/\s+/u).map(bare).filter(Boolean);
    if (parts.length === 0) return false;
    for (let i = 0; i + parts.length <= tokens.length; i++) {
      if (parts.every((p, k) => tokens[i + k] === p)) return true;
    }
    return false;
  };
  const nouns = new Set<string>();
  for (const b of before) if (overlaps(b, s)) for (const n of b.properNouns) if (has(n)) nouns.add(n);
  return [...nouns];
}

function summaryJson(s: DiffSummary): Prisma.InputJsonObject {
  return {
    unchanged: s.unchanged,
    changed: s.changed,
    added: s.added,
    retired: s.retired,
    splits: s.splits,
    merges: s.merges,
    deletes: s.deletes,
    wordEdits: s.wordEdits,
  };
}

/** `[{start, end, words}]` without ids (data-model §6). */
function snapshotJson(sentences: readonly Sentence[]): Prisma.InputJsonArray {
  return sentences.map((s) => ({
    start: s.start,
    end: s.end,
    words: s.words.map((w) => ({ w: w.w, start: w.start, end: w.end, score: w.score })),
  }));
}

/** A stored `timeline_versions.snapshot` as sentences (data-model §6); bad entries are skipped. */
function snapshotSentences(json: Prisma.JsonValue): Sentence[] {
  if (!Array.isArray(json)) return [];
  const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
  return json.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const s = entry as { start?: unknown; end?: unknown; words?: unknown };
    const words = Array.isArray(s.words) ? (s.words as Array<Record<string, unknown>>) : [];
    return [
      {
        start: num(s.start),
        end: num(s.end),
        words: words.map((w) => ({
          w: String(w.w),
          start: num(w.start),
          end: num(w.end),
          score: typeof w.score === 'number' ? w.score : null,
        })),
      },
    ];
  });
}
