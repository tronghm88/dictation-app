/**
 * Reads shared by the lesson editor's load, save and history (spec 005 research R2, R4).
 * Library lessons only: `videos.user_id = library account AND removed_at IS NULL AND
 * status = 'ready'`; every other lesson (also a moderator's own) is `404 not_found`.
 */
import { Prisma } from '@prisma/client';
import type { Word } from '@dictation/timeline';
import { savedByLabel, type TimelineSaver } from '../auth/email';
import { activeSegmentWhere } from '../common/db/active-segments';
import { ProblemException } from '../common/http/problem';
import type { EditorActor, EditorSentenceDto } from './editor-types';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = Prisma.TransactionClient;

export function lessonNotFound(): ProblemException {
  return new ProblemException(404, { code: 'not_found', detail: 'This lesson no longer exists.' });
}

/** Prisma `where` of the lessons the editor may open (research R2). */
export function editableLessonWhere(videoId: string, libraryId: string): Prisma.VideoWhereInput {
  return { id: videoId, userId: libraryId, removedAt: null, status: 'ready' };
}

/** A raw recognised word of `words.data`. */
interface RawWord {
  w: string;
  start: number;
  end: number;
  score?: number | null;
}

/** The raw words of a lesson (`words.data`), or an empty list. */
export function rawWords(data: Prisma.JsonValue | undefined | null): RawWord[] {
  return Array.isArray(data) ? (data as unknown as RawWord[]) : [];
}

const asWord = (w: RawWord): Word => ({
  w: String(w.w),
  start: Number(w.start),
  end: Number(w.end),
  score: typeof w.score === 'number' ? w.score : null,
});

/**
 * The words of a sentence (research R4): its own `segments.words` when the editor wrote it, else
 * `words.data[word_from..word_to]` (never-edited sentences).
 */
export function wordsOf(
  row: { words: Prisma.JsonValue | null; wordFrom: number; wordTo: number },
  raw: readonly RawWord[],
): Word[] {
  if (Array.isArray(row.words)) return (row.words as unknown as RawWord[]).map(asWord);
  return raw.slice(row.wordFrom, row.wordTo + 1).map(asWord);
}

/**
 * The active sentences of a lesson as the editor shows them, in `idx` order, with the number of
 * open library reports (`on_library`) per sentence. `db` may be a transaction (the save answers what it wrote).
 */
export async function editorSentences(db: Db, videoId: string): Promise<EditorSentenceDto[]> {
  const [rows, words, reports] = await Promise.all([
    db.segment.findMany({
      where: { videoId, ...activeSegmentWhere },
      orderBy: { idx: 'asc' },
      select: { id: true, idx: true, start: true, end: true, words: true, wordFrom: true, wordTo: true, enrichPending: true },
    }),
    db.videoWords.findUnique({ where: { videoId }, select: { data: true } }),
    // reports made while the lesson was a learner's own lesson are never counted (security M1)
    db.segmentReport.groupBy({
      by: ['segmentId'],
      where: { videoId, status: 'open', onLibrary: true },
      _count: { _all: true },
    }),
  ]);
  const raw = rawWords(words?.data);
  const open = new Map(reports.map((r) => [r.segmentId, r._count._all]));
  return rows.map((r) => ({
    id: r.id,
    idx: r.idx,
    start: r.start,
    end: r.end,
    words: wordsOf(r, raw),
    translationPending: r.enrichPending,
    openReports: open.get(r.id) ?? 0,
  }));
}

/** Who saved, as ids (no foreign keys: the account may be gone). */
export interface SaverIds {
  adminId: string | null;
  userId: string | null;
}

/**
 * "Saved by" labels (FR-034a) for many savers at once, keyed by `adminId`/`userId`. Moderators see
 * a name, "Moderator" or "Admin"; the admin sees a moderator's email or "Admin".
 */
export async function saverLabels(
  db: Pick<Db, 'user' | 'admin'>,
  savers: readonly SaverIds[],
  viewer: EditorActor['kind'],
): Promise<(saver: SaverIds) => string | null> {
  const userIds = [...new Set(savers.map((s) => s.userId).filter((x): x is string => x !== null))];
  const adminIds = [...new Set(savers.map((s) => s.adminId).filter((x): x is string => x !== null))];
  const [users, admins] = await Promise.all([
    userIds.length
      ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, email: true } })
      : Promise.resolve([]),
    adminIds.length
      ? db.admin.findMany({ where: { id: { in: adminIds } }, select: { id: true, email: true } })
      : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const adminById = new Map(admins.map((a) => [a.id, a]));
  return (s) => {
    let saver: TimelineSaver | null = null;
    if (s.adminId) saver = { kind: 'admin', email: adminById.get(s.adminId)?.email ?? null };
    else if (s.userId) {
      const u = userById.get(s.userId);
      saver = { kind: 'moderator', displayName: u?.displayName ?? null, email: u?.email ?? null };
    }
    return savedByLabel(saver, viewer);
  };
}
