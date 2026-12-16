import { Prisma } from '@prisma/client';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import type { ReportSource } from '../../src/reports/input-builder';
import type { ReportInput } from '../../src/reports/report-types';

/** Rows the fake database returns, one set per call of `practiceAggregates`. */
export interface FakePractice {
  totals: Record<string, number | null>;
  types?: Array<{ errorType: string; count: number }>;
  pairs?: Array<{ expected: string; typed: string; errorType: string; count: number }>;
  hardest?: string[];
}

export const totals = (sentences: number, avgScore: number | null = null, accuracy: number | null = null) => ({
  sentences,
  completed: sentences,
  skipped: 0,
  revealed: 0,
  avgScore,
  accuracy,
  unclassified: 0,
  normalN: sentences,
  normalAcc: accuracy,
  fastN: 0,
  fastAcc: null,
});

/** Records every query; answers the four queries of `practiceAggregates` from `practice`, in order. */
export function fakeReportDb(
  practice: FakePractice[],
  other: { previousLesson?: { videoId: string; completedAt: Date } | null; qualifiedDays?: number } = {},
) {
  const queries: Prisma.Sql[] = [];
  const calls: Array<{ method: string; args: unknown }> = [];
  let call = 0;
  const db = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push(Prisma.sql(strings, ...(values as Prisma.Sql[])));
      const p = practice[Math.floor(call / 4)]!;
      const rows = [[p.totals], p.types ?? [], p.pairs ?? [], (p.hardest ?? []).map((id) => ({ id }))][call % 4];
      call += 1;
      return Promise.resolve(rows);
    },
    lessonCompletion: {
      findFirst: (args: unknown) => {
        calls.push({ method: 'lessonCompletion.findFirst', args });
        return Promise.resolve(other.previousLesson ?? null);
      },
    },
    dailyActivity: {
      count: (args: unknown) => {
        calls.push({ method: 'dailyActivity.count', args });
        return Promise.resolve(other.qualifiedDays ?? 0);
      },
    },
  };
  return { db: db as unknown as ReportSource, queries, calls };
}

export const defaults = SERVER_DEFAULTS;

/** A report input without anything that gives an insight. */
export function reportInput(over: Partial<ReportInput> = {}, current: Partial<ReportInput['current']> = {}): ReportInput {
  return {
    version: 1,
    scope: 'week',
    periodStart: '2026-12-07',
    periodEnd: '2026-12-13',
    current: {
      sentences: 10,
      completed: 0,
      skipped: 10,
      revealed: 0,
      avgScore: null,
      avgFirstSubmitAccuracy: null,
      errorTotal: 0,
      unclassified: 0,
      errorTypes: [],
      speech: { normal: { sentences: 0, accuracy: null }, fast: { sentences: 0, accuracy: null } },
      ...current,
    },
    previous: null,
    qualifiedDays: 0,
    errorPairs: [],
    hardestSegmentIds: [],
    ...over,
  };
}
