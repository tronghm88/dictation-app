/**
 * Quality check of the AI level estimate (spec 004 SC-011 to SC-013; contracts/setup-cli.md).
 *
 *   npm run level:eval -w apps/api
 *
 * Needs DATABASE_URL only. Read-only. For library lessons with an admin-confirmed level it
 * compares the latest estimate with the confirmed level (exact and within-one rates); for
 * lessons with at least 2 estimates of the same prompt version and model it checks whether the
 * last two agree. The valid-estimate rate is the share of the check set (lessons with a
 * confirmed level) that has a stored estimate: only valid estimates are stored, an invalid one
 * is "no estimate" (research R12). Prints counts and rates only: no titles, no text, no ids.
 */
import { type Cefr, PrismaClient } from '@prisma/client';

const LEVELS: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export interface EvalEstimate {
  level: Cefr;
  promptVersion: string;
  model: string;
  createdAt: Date;
}

export interface EvalLesson {
  /** Admin-confirmed level, or null. */
  confirmed: Cefr | null;
  estimates: readonly EvalEstimate[];
}

export interface LevelEvalReport {
  /** The check set: lessons with a confirmed level (SC-011). */
  checkSet: number;
  /** Lessons of the check set with a stored (valid) estimate. */
  checked: number;
  exact: number;
  withinOne: number;
  /** Lessons whose latest estimate has an earlier one of the same prompt version and model. */
  repeatLessons: number;
  repeatAgree: number;
}

const byTime = (a: EvalEstimate, b: EvalEstimate): number => a.createdAt.getTime() - b.createdAt.getTime();

/** Goal of SC-013: share of the check set with a valid estimate. */
export const VALID_ESTIMATE_GOAL_PERCENT = 95;

/** The maths of SC-011 to SC-013 (pure, unit-tested). */
export function evaluateLevels(lessons: readonly EvalLesson[]): LevelEvalReport {
  const report: LevelEvalReport = {
    checkSet: 0,
    checked: 0,
    exact: 0,
    withinOne: 0,
    repeatLessons: 0,
    repeatAgree: 0,
  };
  for (const lesson of lessons) {
    if (lesson.confirmed) report.checkSet += 1;
    const sorted = [...lesson.estimates].sort(byTime);
    const latest = sorted[sorted.length - 1];
    if (!latest) continue;
    if (lesson.confirmed) {
      report.checked += 1;
      const diff = Math.abs(LEVELS.indexOf(latest.level) - LEVELS.indexOf(lesson.confirmed));
      if (diff === 0) report.exact += 1;
      if (diff <= 1) report.withinOne += 1;
    }
    // repeat agreement only within the same prompt version and model (an older prompt does not count)
    const same = sorted.filter((e) => e.promptVersion === latest.promptVersion && e.model === latest.model);
    if (same.length >= 2) {
      report.repeatLessons += 1;
      if (same[same.length - 2]!.level === latest.level) report.repeatAgree += 1;
    }
  }
  return report;
}

const percent = (part: number, whole: number): string => (whole === 0 ? 'n/a' : `${Math.round((part / whole) * 100)}%`);

/** The lines to print: counts and rates only. */
export function formatReport(r: LevelEvalReport): string[] {
  return [
    `checked ${r.checked}, exact ${percent(r.exact, r.checked)}, within one level ${percent(r.withinOne, r.checked)}`,
    `repeat agreement ${percent(r.repeatAgree, r.repeatLessons)} (${r.repeatLessons} lessons)`,
    `valid estimate ${percent(r.checked, r.checkSet)} (${r.checked} of ${r.checkSet} lessons, goal ≥ ${VALID_ESTIMATE_GOAL_PERCENT}%)`,
  ];
}

type EvalClient = Pick<PrismaClient, 'video'>;

/** Library lessons (not removed) with their estimate history; reads levels and versions only. */
export async function loadLessons(prisma: EvalClient): Promise<EvalLesson[]> {
  const rows = await prisma.video.findMany({
    where: { user: { kind: 'library' }, removedAt: null },
    select: {
      cefrLevel: true,
      levelEstimates: { select: { level: true, promptVersion: true, model: true, createdAt: true } },
    },
  });
  return rows.map((r) => ({ confirmed: r.cefrLevel, estimates: r.levelEstimates }));
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');
  const prisma = new PrismaClient();
  try {
    const lines = formatReport(evaluateLevels(await loadLessons(prisma)));
    process.stdout.write(`${lines.join('\n')}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`level:eval failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
