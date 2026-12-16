/**
 * Writes of `daily_activity` and `lesson_completions` (FR-070 to FR-073). Called inside the
 * transaction that records the practice itself. The day is the learner's local day of `now`.
 */
import { Prisma } from '@prisma/client';
import type { ServerDefaults } from '../common/config/config';
import { requireUserId } from '../common/db/user-scoped';

export interface ActivityContext {
  now: Date;
  /** Valid IANA name, see `userTimeZone`. */
  timeZone: string;
  streak: ServerDefaults['streak'];
}

export interface ActivityDelta {
  activeSeconds?: number;
  sentencesDone?: number;
  cardsReviewed?: number;
  lessonsCompleted?: number;
}

type Tx = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

const DAY_S = 86_400;

/** Adds to the counters of the local day; `qualified` never goes back to false. */
export async function addDailyActivity(tx: Tx, userId: string, delta: ActivityDelta, ctx: ActivityContext): Promise<void> {
  const { activeSeconds = 0, sentencesDone = 0, cardsReviewed = 0, lessonsCompleted = 0 } = delta;
  const minSeconds = ctx.streak.minActiveMinutes * 60;
  await tx.$executeRaw`
    INSERT INTO daily_activity AS d
      (user_id, date, active_seconds, sentences_done, cards_reviewed, lessons_completed, qualified)
    VALUES (${requireUserId(userId)}::uuid, (${ctx.now}::timestamptz AT TIME ZONE ${ctx.timeZone})::date,
            ${activeSeconds}::int, ${sentencesDone}::int, ${cardsReviewed}::int, ${lessonsCompleted}::int,
            ${activeSeconds >= minSeconds || lessonsCompleted >= ctx.streak.minLessons})
    ON CONFLICT (user_id, date) DO UPDATE SET
      active_seconds = least(d.active_seconds + excluded.active_seconds, ${DAY_S}::int),
      sentences_done = d.sentences_done + excluded.sentences_done,
      cards_reviewed = d.cards_reviewed + excluded.cards_reviewed,
      lessons_completed = d.lessons_completed + excluded.lessons_completed,
      qualified = d.qualified
        OR d.active_seconds + excluded.active_seconds >= ${minSeconds}::int
        OR d.lessons_completed + excluded.lessons_completed >= ${ctx.streak.minLessons}::int`;
}

/** Records the first completion of a lesson (FR-072). Returns false when it was completed before. */
export async function recordFirstCompletion(tx: Tx, userId: string, videoId: string, ctx: ActivityContext): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    INSERT INTO lesson_completions (user_id, video_id, completed_at, local_date)
    VALUES (${requireUserId(userId)}::uuid, ${videoId}::uuid, ${ctx.now},
            (${ctx.now}::timestamptz AT TIME ZONE ${ctx.timeZone})::date)
    ON CONFLICT (user_id, video_id) DO NOTHING RETURNING 1 AS inserted`;
  if (rows.length === 0) return false;
  await addDailyActivity(tx, userId, { lessonsCompleted: 1 }, ctx);
  return true;
}
