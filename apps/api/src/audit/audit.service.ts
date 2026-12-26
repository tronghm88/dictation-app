import { Injectable } from '@nestjs/common';
import type { AuditKind, Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { maskEmail } from '../auth/email';
import { PrismaService } from '../common/db/prisma.service';

export interface AuditRecord {
  kind: AuditKind;
  outcome: string;
  adminId?: string;
  /** spec 005: the moderator (learner account) who acted; `adminId` stays for the admin. */
  actorUserId?: string;
  targetUserId?: string;
  /** Plain email of the target learner; only its masked form is stored. */
  targetEmail?: string;
  ip?: string;
  /** Build with `auditDetail.*` only: ids, masked emails and changed values; never lesson text. */
  detail?: AuditDetail;
}

/** A learner's daily lesson quota as the admin sets it (spec 004 contracts/admin-api-delta.md). */
export type QuotaSetting = { mode: 'default' } | { mode: 'custom'; value: number } | { mode: 'unlimited' };

/** Detail JSON of an audit row (spec 004 data-model §6). Values are ids, codes and numbers only. */
export type AuditDetail = { readonly [key: string]: Prisma.InputJsonValue | null };

const ids = (list: readonly string[]): string[] => [...list];

/** Counts of one timeline save (spec 005 data-model §6); the same shape as `timeline_versions.summary`. */
export interface TimelineSummaryCounts {
  unchanged: number;
  changed: number;
  added: number;
  retired: number;
  splits: number;
  merges: number;
  deletes: number;
  wordEdits: number;
}

const SUMMARY_KEYS = [
  'unchanged',
  'changed',
  'added',
  'retired',
  'splits',
  'merges',
  'deletes',
  'wordEdits',
] as const;

/** Copies the known count fields only, so no sentence text can reach the audit row. */
const summaryCounts = (s: TimelineSummaryCounts): Record<(typeof SUMMARY_KEYS)[number], number> =>
  Object.fromEntries(SUMMARY_KEYS.map((k) => [k, Number(s[k])])) as Record<
    (typeof SUMMARY_KEYS)[number],
    number
  >;

/** Changed lesson information as `[old, new]` pairs (spec 005 R11); absent = unchanged. */
export interface LessonInfoChanges {
  title?: readonly [string | null, string | null];
  cefrLevel?: readonly [string | null, string | null];
  categoryId?: readonly [string | null, string | null];
  tags?: readonly [readonly string[], readonly string[]];
}

export interface PlaylistImportAuditSource {
  importId: string;
  sourceKind: 'playlist' | 'channel';
  sourceId: string;
  /** null for a finished import whose category was removed */
  categoryId: string | null;
}

export type ReportStatusValue = 'open' | 'resolved' | 'dismissed';

/**
 * Detail builders for the audit kinds. They take ids and changed values only, so sentences and
 * full emails cannot end up in the audit log (spec 003 R7 rules). Library lesson details (a
 * category name; the old and new title and tags in `lesson_info_set`, spec 005 data-model §7) are
 * library organisation data, not learner data.
 */
export const auditDetail = {
  /** `library_access_on` / `library_access_off` */
  libraryAccess: (enabled: boolean): AuditDetail => ({ enabled }),
  /** `ai_access_set` (spec 013): the new state */
  aiAccessSet: (enabled: boolean): AuditDetail => ({ enabled }),
  /** `quota_set`: old and new value */
  quotaSet: (before: QuotaSetting, after: QuotaSetting): AuditDetail => ({
    before: { ...before },
    after: { ...after },
  }),
  /** `library_add_link` */
  libraryAddLink: (videoId: string, youtubeId: string): AuditDetail => ({ videoId, youtubeId }),
  /** `library_move`: the learner's lesson ids (ownership changes, ids stay) */
  libraryMove: (fromUserId: string, videoIds: readonly string[]): AuditDetail => ({
    fromUserId,
    videoIds: ids(videoIds),
  }),
  /** `library_remove`: `mode` is `delete` here; `return` is logged as `library_return` */
  libraryRemove: (videoId: string, mode: 'return' | 'delete'): AuditDetail => ({ videoId, mode }),
  /** `library_return` */
  libraryReturn: (videoId: string, toUserId: string): AuditDetail => ({ videoId, toUserId }),
  /** `library_meta_set`: only the fields that changed */
  libraryMetaSet: (
    videoId: string,
    changes: { categoryId?: string | null; cefrLevel?: string | null; tags?: readonly string[] },
  ): AuditDetail => ({
    videoId,
    ...(changes.categoryId !== undefined ? { categoryId: changes.categoryId } : {}),
    ...(changes.cefrLevel !== undefined ? { cefrLevel: changes.cefrLevel } : {}),
    ...(changes.tags !== undefined ? { tags: [...changes.tags] } : {}),
  }),
  /** `category_add` */
  categoryAdd: (categoryId: string, name: string): AuditDetail => ({ categoryId, name }),
  /** `category_add` by a folder import with `--category` (no admin id) */
  categoryAddByWorker: (categoryId: string, name: string, deviceId: string): AuditDetail => ({
    actor: 'worker',
    deviceId,
    categoryId,
    name,
  }),
  /** `category_rename` */
  categoryRename: (categoryId: string, before: string, after: string): AuditDetail => ({
    categoryId,
    before,
    after,
  }),
  /** `category_reorder`: the new order */
  categoryReorder: (categoryIds: readonly string[]): AuditDetail => ({ categoryIds: ids(categoryIds) }),
  /** `category_remove` */
  categoryRemove: (categoryId: string): AuditDetail => ({ categoryId }),
  /** `suggestion_approve`: the learner's lesson, the library copy, and suggestions rejected with it */
  suggestionApprove: (
    suggestionId: string,
    videoId: string,
    libraryVideoId: string,
    autoRejectedIds: readonly string[] = [],
  ): AuditDetail => ({ suggestionId, videoId, libraryVideoId, autoRejectedIds: ids(autoRejectedIds) }),
  /** `suggestion_reject` */
  suggestionReject: (suggestionId: string, videoId: string): AuditDetail => ({ suggestionId, videoId }),
  /** `level_estimate_request` */
  levelEstimateRequest: (videoId: string, jobId: string): AuditDetail => ({ videoId, jobId }),
  /** `device_library`: set by the operator CLI `device:library` (no admin id) */
  deviceLibrary: (deviceId: string, enabled: boolean): AuditDetail => ({ actor: 'cli', deviceId, enabled }),

  // spec 005 (data-model §7, research R11). Library lesson titles are lesson metadata and may be
  // logged in `lesson_info_set`; sentence text never is.
  /** `moderator_on`: the target is in `target_user_id` / `target_email_masked` */
  moderatorOn: (): AuditDetail => ({}),
  /** `moderator_off` */
  moderatorOff: (): AuditDetail => ({}),
  /** `lesson_info_set`: `[old, new]` of the changed fields only */
  lessonInfoSet: (videoId: string, changes: LessonInfoChanges): AuditDetail => ({
    videoId,
    changes: {
      ...(changes.title !== undefined ? { title: [changes.title[0], changes.title[1]] } : {}),
      ...(changes.cefrLevel !== undefined ? { cefrLevel: [changes.cefrLevel[0], changes.cefrLevel[1]] } : {}),
      ...(changes.categoryId !== undefined
        ? { categoryId: [changes.categoryId[0], changes.categoryId[1]] }
        : {}),
      ...(changes.tags !== undefined ? { tags: [ids(changes.tags[0]), ids(changes.tags[1])] } : {}),
    },
  }),
  /** `timeline_save`: versions and summary counts only */
  timelineSave: (
    videoId: string,
    fromVersion: number,
    toVersion: number,
    summary: TimelineSummaryCounts,
  ): AuditDetail => ({
    videoId,
    fromVersion,
    toVersion,
    summary: summaryCounts(summary),
  }),
  /** `timeline_restore`: like `timeline_save`, plus the version that was restored */
  timelineRestore: (
    videoId: string,
    fromVersion: number,
    toVersion: number,
    summary: TimelineSummaryCounts,
    restoredFrom: number,
  ): AuditDetail => ({ videoId, fromVersion, toVersion, summary: summaryCounts(summary), restoredFrom }),
  /** `playlist_import_create`, `_confirm`, `_pause`, `_resume`, `_cancel`, `_delete` (spec 006):
   * ids and the canonical source only (no list or video titles) */
  playlistImport: (p: PlaylistImportAuditSource): AuditDetail => ({
    importId: p.importId,
    sourceKind: p.sourceKind,
    sourceId: p.sourceId,
    categoryId: p.categoryId,
  }),
  // spec 007 (FR-038, FR-041): ids and changed field names only, never question text
  /** `quiz_question_edit`: the replaced version and the new one */
  quizQuestionEdit: (
    videoId: string,
    questionId: string,
    newQuestionId: string,
    fields: readonly string[],
  ): AuditDetail => ({ videoId, questionId, newQuestionId, fields: ids(fields) }),
  /** `quiz_question_remove` */
  quizQuestionRemove: (videoId: string, questionId: string): AuditDetail => ({ videoId, questionId }),
  /** `quiz_recreate_request` (moderator or admin) */
  quizRecreateRequest: (videoId: string, jobId: string): AuditDetail => ({ videoId, jobId }),
  /** `quiz_report_status_set`: `closedReportIds` are the other reports an accept closed */
  quizReportStatusSet: (
    reportId: string,
    videoId: string,
    questionId: string,
    from: string,
    to: string,
    closedReportIds: readonly string[],
  ): AuditDetail => ({ reportId, videoId, questionId, from, to, closedReportIds: ids(closedReportIds) }),
  /** `report_status_set` */
  reportStatusSet: (
    reportId: string,
    videoId: string,
    from: ReportStatusValue,
    to: ReportStatusValue,
  ): AuditDetail => ({
    reportId,
    videoId,
    from,
    to,
  }),
};

/**
 * Append-only audit log (spec 003 R7, FR-012, FR-037). Rows are only inserted, never updated or
 * deleted by the app. No password, token or full email is ever stored.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** `db`: the caller's transaction, when the row must be saved together with the change. */
  async record(
    r: AuditRecord,
    db: Pick<Prisma.TransactionClient, 'auditEvent'> = this.prisma,
  ): Promise<void> {
    await db.auditEvent.create({
      data: {
        id: uuidv7(),
        kind: r.kind,
        outcome: r.outcome,
        adminId: r.adminId ?? null,
        actorUserId: r.actorUserId ?? null,
        targetUserId: r.targetUserId ?? null,
        targetEmailMasked: r.targetEmail ? maskEmail(r.targetEmail) : null,
        ip: normalizeIp(r.ip),
        ...(r.detail ? { detail: r.detail as Prisma.InputJsonObject } : {}),
      },
    });
  }
}

/** `inet` accepts IPv4/IPv6 only; Express may give `::ffff:1.2.3.4`, which Postgres accepts too. */
function normalizeIp(ip: string | undefined): string | null {
  if (!ip) return null;
  return /^[0-9a-f:.]+$/i.test(ip) ? ip : null;
}
