// Query keys and shared helpers of the lesson list and the add form.
import type { MyLimits, SuggestionStatus } from '../../api';

/** Prefix of every lesson list query (invalidate this after an add or a cancel). */
export const videosQueryKey = ['videos'] as const;

/** Own lessons only (`mine`), or everything this learner may read (`all`, no `origin` is sent). */
export type OriginFilter = 'all' | 'mine';

export const videoListQueryKey = (origin: OriginFilter) => [...videosQueryKey, origin] as const;

/** `GET /me/limits` (spec 004 FR-022). */
export const limitsQueryKey = ['me', 'limits'] as const;

/** The library needs its switch on and access for this learner (spec 004 FR-004). */
export const canSeeLibrary = (limits: MyLimits | undefined): boolean =>
  Boolean(limits?.libraryEnabled && limits.libraryAccess);

/** "Bài mới hôm nay: 0/1" or "Không giới hạn mỗi ngày" (ui-text quota.line / quota.unlimited). */
export function quotaLine(limits: MyLimits): string {
  return limits.dailyLessonQuota === null
    ? 'Không giới hạn mỗi ngày'
    : `Bài mới hôm nay: ${limits.usedToday}/${limits.dailyLessonQuota}`;
}

/** ui-text `lesson.removed` (spec 004 US5): the lesson was removed from the library. */
export const LESSON_REMOVED = 'Bài học này đã bị gỡ.';

/** Router state of `/videos`: a note to show once (for example after a removed lesson). */
export interface ListNotice {
  notice: string;
}

/** ui-text `suggest.*`: state of the learner's library suggestion (spec 004 US4). */
export const SUGGESTION_LABELS: Record<SuggestionStatus, string> = {
  pending: 'Đã đề xuất',
  approved: 'Đã được thêm vào thư viện',
  rejected: 'Không được thêm vào thư viện',
};
