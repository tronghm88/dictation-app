/**
 * Practice numbers of one learner in one time window (FR-061 to FR-065). The statistics page and
 * the reports both use these functions, so the numbers of a report always match the statistics
 * of the same period (F-35). Everything is computed in SQL from finished attempts (completed,
 * skipped, revealed); in-progress attempts are never counted.
 */
import { Prisma, type PrismaClient, type WordErrorType } from '@prisma/client';
import type { ServerDefaults } from '../common/config/config';
import { activeSegmentSql } from '../common/db/active-segments';
import { requireUserId } from '../common/db/user-scoped';

export interface PracticeWindow {
  /** First instant of the window (included). */
  from: Date;
  /** End of the window (not included). */
  to: Date;
  /** Only this lesson. */
  videoId?: string;
}

export interface ErrorTypeShare {
  errorType: WordErrorType;
  count: number;
  /** 0–1, 4 decimals. */
  share: number;
}

export interface ErrorPair {
  expected: string;
  typed: string;
  errorType: WordErrorType;
  count: number;
}

interface SpeechBucket {
  /** Sentences with a first check. */
  sentences: number;
  /** Average first-check accuracy, 0–1. */
  accuracy: number | null;
}

export interface PracticeAggregates {
  sentences: number;
  completed: number;
  skipped: number;
  revealed: number;
  /** 0–100, 1 decimal. */
  avgScore: number | null;
  /** 0–1, 4 decimals. */
  avgFirstSubmitAccuracy: number | null;
  errorTotal: number;
  /**
   * Sentences with a wrong first check but no stored word errors: practised before word errors
   * were stored (2026-12-16), or not classified. Their mistakes are in no error number.
   */
  unclassified: number;
  /** Most frequent first. */
  errorTypes: ErrorTypeShare[];
  /** `fast` = more words per second than `reports.insightThresholds.fastSpeechRate`. */
  speech: { normal: SpeechBucket; fast: SpeechBucket };
  /** Repeated mistakes: wrong or misspelt words typed at least `reports.minPairCount` times. */
  errorPairs: ErrorPair[];
  /**
   * Sentences with the lowest average score below 100, at most `reports.practiceSentences`. Only
   * active sentences (a retired one cannot be practised again, spec 005 R3); every other number
   * here is history and keeps the attempts of retired sentences.
   */
  hardestSegmentIds: string[];
}

type Db = Pick<PrismaClient, '$queryRaw'>;

/**
 * Subquery with the learner's finished attempts in the window; use it as
 * `FROM ${finishedAttemptsSql(userId, window)} f`. Columns: `id, segment_id, video_id, status,
 * score, first_submit_accuracy, ended_at, speech_rate`.
 */
export function finishedAttemptsSql(userId: string, { from, to, videoId }: PracticeWindow): Prisma.Sql {
  return Prisma.sql`(
    SELECT a.id, a.segment_id, g.video_id, a.status, a.score, a.first_submit_accuracy, a.ended_at, g.speech_rate
    FROM segment_attempts a
    JOIN practice_sessions s ON s.id = a.session_id
    JOIN segments g ON g.id = a.segment_id
    WHERE s.user_id = ${requireUserId(userId)}::uuid
      AND a.status <> 'in_progress' AND a.ended_at >= ${from} AND a.ended_at < ${to}
      ${videoId ? Prisma.sql`AND g.video_id = ${videoId}::uuid` : Prisma.empty}
  )`;
}

const round = (n: number | null, decimals: number): number | null =>
  n === null ? null : Math.round(n * 10 ** decimals) / 10 ** decimals;

interface TotalsRow {
  sentences: number;
  completed: number;
  skipped: number;
  revealed: number;
  avgScore: number | null;
  accuracy: number | null;
  unclassified: number;
  normalN: number;
  normalAcc: number | null;
  fastN: number;
  fastAcc: number | null;
}

const noPractice = (): PracticeAggregates => ({
  sentences: 0,
  completed: 0,
  skipped: 0,
  revealed: 0,
  avgScore: null,
  avgFirstSubmitAccuracy: null,
  errorTotal: 0,
  unclassified: 0,
  errorTypes: [],
  speech: { normal: { sentences: 0, accuracy: null }, fast: { sentences: 0, accuracy: null } },
  errorPairs: [],
  hardestSegmentIds: [],
});

export async function practiceAggregates(
  db: Db,
  userId: string,
  window: PracticeWindow,
  defaults: Pick<ServerDefaults, 'reports'>,
): Promise<PracticeAggregates> {
  const { topErrorPairs, practiceSentences, minPairCount, insightThresholds } = defaults.reports;
  const attempts = finishedAttemptsSql(userId, window);
  const fast = Prisma.sql`f.speech_rate > ${insightThresholds.fastSpeechRate}::float8`;

  // one after the other: the caller may pass a transaction client (one connection)
  const [t] = await db.$queryRaw<TotalsRow[]>`
    SELECT count(*)::int AS sentences,
           (count(*) FILTER (WHERE f.status = 'completed'))::int AS completed,
           (count(*) FILTER (WHERE f.status = 'skipped'))::int AS skipped,
           (count(*) FILTER (WHERE f.status = 'revealed'))::int AS revealed,
           avg(f.score)::float8 AS "avgScore",
           avg(f.first_submit_accuracy)::float8 AS accuracy,
           (count(*) FILTER (WHERE f.first_submit_accuracy < 1
             AND NOT EXISTS (SELECT 1 FROM word_errors e WHERE e.attempt_id = f.id)))::int AS unclassified,
           (count(f.first_submit_accuracy) FILTER (WHERE NOT ${fast}))::int AS "normalN",
           (avg(f.first_submit_accuracy) FILTER (WHERE NOT ${fast}))::float8 AS "normalAcc",
           (count(f.first_submit_accuracy) FILTER (WHERE ${fast}))::int AS "fastN",
           (avg(f.first_submit_accuracy) FILTER (WHERE ${fast}))::float8 AS "fastAcc"
    FROM ${attempts} f`;
  // the report scheduler often asks for periods without practice
  if (!t || t.sentences === 0) return noPractice();
  const types = await db.$queryRaw<Array<{ errorType: WordErrorType; count: number }>>`
    SELECT e.error_type::text AS "errorType", count(*)::int AS count
    FROM ${attempts} f JOIN word_errors e ON e.attempt_id = f.id
    GROUP BY e.error_type ORDER BY count(*) DESC, e.error_type::text`;
  // a missing or extra word has no pair: one side is empty
  const errorPairs = await db.$queryRaw<ErrorPair[]>`
    SELECT e.expected, e.typed, e.error_type::text AS "errorType", count(*)::int AS count
    FROM ${attempts} f JOIN word_errors e ON e.attempt_id = f.id
    WHERE e.expected <> '' AND e.typed <> ''
    GROUP BY e.expected, e.typed, e.error_type HAVING count(*) >= ${minPairCount}::int
    ORDER BY count(*) DESC, e.expected, e.typed LIMIT ${topErrorPairs}::int`;
  const hardest = await db.$queryRaw<Array<{ id: string }>>`
    SELECT f.segment_id::text AS id FROM ${attempts} f
    JOIN segments g ON g.id = f.segment_id AND ${activeSegmentSql('g')}
    GROUP BY f.segment_id HAVING avg(f.score) < 100
    ORDER BY avg(f.score), f.segment_id LIMIT ${practiceSentences}::int`;

  const errorTotal = types.reduce((sum, e) => sum + e.count, 0);
  return {
    sentences: t.sentences,
    completed: t.completed,
    skipped: t.skipped,
    revealed: t.revealed,
    avgScore: round(t.avgScore, 1),
    avgFirstSubmitAccuracy: round(t.accuracy, 4),
    errorTotal,
    unclassified: t.unclassified,
    errorTypes: types.map((e) => ({ ...e, share: round(e.count / errorTotal, 4) ?? 0 })),
    speech: {
      normal: { sentences: t.normalN, accuracy: round(t.normalAcc, 4) },
      fast: { sentences: t.fastN, accuracy: round(t.fastAcc, 4) },
    },
    errorPairs,
    hardestSegmentIds: hardest.map((h) => h.id),
  };
}
