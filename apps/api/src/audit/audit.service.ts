import { Injectable } from '@nestjs/common';
import type { AuditKind, Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { maskEmail } from '../auth/email';
import { PrismaService } from '../common/db/prisma.service';

export interface AuditRecord {
  kind: AuditKind;
  outcome: string;
  adminId?: string;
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

/**
 * Detail builders for the spec 004 audit kinds. They take ids and changed values only, so lesson
 * titles, sentences and full emails cannot end up in the audit log (spec 003 R7 rules).
 * A category name is library organisation data, not lesson text or account data.
 */
export const auditDetail = {
  /** `library_access_on` / `library_access_off` */
  libraryAccess: (enabled: boolean): AuditDetail => ({ enabled }),
  /** `quota_set`: old and new value */
  quotaSet: (before: QuotaSetting, after: QuotaSetting): AuditDetail => ({ before: { ...before }, after: { ...after } }),
  /** `library_add_link` */
  libraryAddLink: (videoId: string, youtubeId: string): AuditDetail => ({ videoId, youtubeId }),
  /** `library_move`: the learner's lesson ids (ownership changes, ids stay) */
  libraryMove: (fromUserId: string, videoIds: readonly string[]): AuditDetail => ({ fromUserId, videoIds: ids(videoIds) }),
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
  categoryRename: (categoryId: string, before: string, after: string): AuditDetail => ({ categoryId, before, after }),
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
};

/**
 * Append-only audit log (spec 003 R7, FR-012, FR-037). Rows are only inserted, never updated or
 * deleted by the app. No password, token or full email is ever stored.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** `db`: the caller's transaction, when the row must be saved together with the change. */
  async record(r: AuditRecord, db: Pick<Prisma.TransactionClient, 'auditEvent'> = this.prisma): Promise<void> {
    await db.auditEvent.create({
      data: {
        id: uuidv7(),
        kind: r.kind,
        outcome: r.outcome,
        adminId: r.adminId ?? null,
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
