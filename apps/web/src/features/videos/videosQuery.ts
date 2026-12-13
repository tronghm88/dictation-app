// Query keys and shared helpers of the lesson list and the add form.
import type { MyLimits, SuggestionStatus } from '../../api';

/** Prefix of every lesson list query (invalidate this after an add or a cancel). */
export const videosQueryKey = ['videos'] as const;

/** "Library" / "Mine" filter of the list (spec 004 FR-005); `all` sends no `origin`. */
export type OriginFilter = 'all' | 'mine' | 'library';

/** Library filters in the key (spec 004 FR-035); no filters → the plain `['videos', origin]` key. */
export interface ListFilterKey {
  categoryId: string | null;
  level: string | null;
  tags: readonly string[];
}

export const videoListQueryKey = (origin: OriginFilter, filters?: ListFilterKey) =>
  filters && (filters.categoryId || filters.level || filters.tags.length > 0)
    ? ([...videosQueryKey, origin, filters] as const)
    : ([...videosQueryKey, origin] as const);

/** `GET /me/limits` (spec 004 FR-022). */
export const limitsQueryKey = ['me', 'limits'] as const;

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
