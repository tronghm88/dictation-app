// The learner's own categories (fast 20261226-062710): data and filtering of "File của tôi".
import { useQuery } from '@tanstack/react-query';
import type { MyCategory, Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';

export const myCategoriesQueryKey = ['me', 'categories'] as const;

/** Same limit as the api. */
export const CATEGORY_NAME_MAX = 60;

/** Value of `?category=` for the lessons without a category. */
export const NO_CATEGORY = 'none';

export const NO_CATEGORY_LABEL = 'Chưa phân loại';

export function useMyCategories() {
  const api = useApi();
  return useQuery({
    queryKey: myCategoriesQueryKey,
    queryFn: async () => (await api.get('/me/categories')).categories,
  });
}

/** The chosen filter entry; null = all. A category that no longer exists means all. */
export function shownCategory(param: string | null, categories: readonly MyCategory[]): string | null {
  if (categories.length === 0 || param === null) return null;
  return param === NO_CATEGORY || categories.some((c) => c.id === param) ? param : null;
}

export function lessonsOf(videos: readonly Video[], shown: string | null): Video[] {
  if (shown === null) return [...videos];
  return videos.filter((v) => (v.myCategoryId ?? NO_CATEGORY) === shown);
}
