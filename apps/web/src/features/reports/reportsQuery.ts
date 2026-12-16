import type { Report } from '../../api/types';

/** Start of the key of every report list; the text in them depends on the learner's language. */
export const reportsQueryKey = ['reports'] as const;

export type ReportScope = Report['scope'];

/** The AI part arrives within minutes (US6): look again now and then, only while one is waited for. */
const PENDING_REFETCH_MS = 30_000;

export const reportsRefetchInterval = (reports: Report[] | undefined): number | false =>
  reports?.some((r) => r.aiStatus === 'pending') ? PENDING_REFETCH_MS : false;
