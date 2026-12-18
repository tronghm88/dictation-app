// Query keys and texts of the learner library pages (fast 20261214-203557, spec 004 US6).
import type { LibraryFilterValue } from '../videos/LibraryFilters';

/** `GET /library/categories`: categories with their ready-lesson counts. */
export const libraryCategoriesQueryKey = ['library', 'categories'] as const;

/** Lessons of one category (`none` = without a category), from `GET /videos`. */
export const libraryCategoryLessonsQueryKey = (categoryId: string, filters: LibraryFilterValue) =>
  ['videos', 'library', 'category', categoryId, filters] as const;

/** Route value of "Chưa phân loại" (and the `categoryId` sent to the api). */
export const UNCATEGORIZED_ID = 'none';

export const LIBRARY_EMPTY = 'Thư viện chưa có bài nào.';
export const LIBRARY_CLOSED = 'Thư viện chưa mở cho tài khoản của bạn.';
export const CATEGORY_EMPTY = 'Chủ đề này chưa có bài nào.';
export const NO_MATCH = 'Không có bài nào khớp bộ lọc.';

/** ui-text `library.lessonCount`: "2 bài". */
export const lessonCountText = (n: number) => `${n} bài`;
