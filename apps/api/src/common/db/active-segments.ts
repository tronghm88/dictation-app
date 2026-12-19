/**
 * Active sentences (spec 005 research R3). The lesson editor never deletes a sentence row: a
 * changed, split, merged or deleted sentence gets `retired_at` and new rows are inserted. Every
 * read of lesson content (the lesson, reports, practice, progress, the "practise these
 * sentences" lists, the admin detail, the suggestion copy) must use one of these filters.
 * History reads (attempt totals, minutes, error stats, streak, AI report input, notebook source)
 * keep reading retired rows on purpose (FR-031).
 */
import { Prisma } from '@prisma/client';

/** Prisma `where` for active sentences: spread it into a `SegmentWhereInput`. */
export const activeSegmentWhere = Object.freeze({ retiredAt: null }) satisfies Prisma.SegmentWhereInput;

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/i;

/** The same rule as a raw SQL condition on the `segments` table aliased `alias` (default `g`). */
export function activeSegmentSql(alias = 'g'): Prisma.Sql {
  if (!SQL_ALIAS.test(alias)) throw new Error('Invalid SQL alias');
  return Prisma.sql`${Prisma.raw(alias)}.retired_at IS NULL`;
}
