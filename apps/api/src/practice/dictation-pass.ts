/**
 * The learner's dictation state of lessons in the current pass (FR-072, spec 010 data-model):
 * attempts started at or after `lesson_progress.pass_started_at`, all attempts without a restart.
 * One query for any number of lessons. Retired sentences do not count (spec 005 R3).
 */
import type { Prisma } from '@prisma/client';
import { activeSegmentSql } from '../common/db/active-segments';
import { requireUserId } from '../common/db/user-scoped';

export interface DictationPass {
  /** Active sentences whose latest attempt of this pass is finished. */
  done: number;
  /** Active sentences of the lesson. */
  total: number;
  /** This pass has an attempt, or the lesson was restarted. A saved position alone is not work. */
  started: boolean;
  /**
   * The last work: an attempt started, saved progress or ended, or a restart.
   * `lesson_progress.updated_at` is not used.
   */
  lastAt: Date | null;
}

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function dictationPassState(db: Db, userId: string, videoIds: string[]): Promise<Map<string, DictationPass>> {
  if (videoIds.length === 0) return new Map();
  const uid = requireUserId(userId);
  const rows = await db.$queryRaw<Array<DictationPass & { videoId: string }>>`
    WITH lessons AS (
      SELECT l.video_id, p.pass_started_at
      FROM unnest(${videoIds}::uuid[]) AS l(video_id)
      LEFT JOIN lesson_progress p ON p.user_id = ${uid}::uuid AND p.video_id = l.video_id
    ), work AS (
      SELECT g.video_id, a.id, a.segment_id, a.status, a.started_at, a.ended_at, a.progress_at
      FROM segment_attempts a
      JOIN practice_sessions s ON s.id = a.session_id
      JOIN segments g ON g.id = a.segment_id
      WHERE s.user_id = ${uid}::uuid AND g.video_id = ANY(${videoIds}::uuid[])
    ), latest AS (
      SELECT DISTINCT ON (w.segment_id) w.segment_id, w.status
      FROM work w JOIN lessons l ON l.video_id = w.video_id
      WHERE l.pass_started_at IS NULL OR w.started_at >= l.pass_started_at
      ORDER BY w.segment_id, w.started_at DESC, w.id DESC
    )
    SELECT l.video_id::text AS "videoId",
           (SELECT count(*)::int FROM segments g
             WHERE g.video_id = l.video_id AND ${activeSegmentSql('g')}) AS total,
           (SELECT count(*)::int FROM segments g JOIN latest x ON x.segment_id = g.id
             WHERE g.video_id = l.video_id AND ${activeSegmentSql('g')} AND x.status <> 'in_progress') AS done,
           (l.pass_started_at IS NOT NULL OR EXISTS (SELECT 1 FROM work w WHERE w.video_id = l.video_id)) AS started,
           greatest(
             (SELECT max(greatest(w.started_at, w.ended_at, w.progress_at)) FROM work w WHERE w.video_id = l.video_id),
             l.pass_started_at
           ) AS "lastAt"
    FROM lessons l`;
  return new Map(rows.map(({ videoId, ...state }) => [videoId, state]));
}
