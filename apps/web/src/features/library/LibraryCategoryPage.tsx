// One library category (fast 20261214-203557, spec 004 US6): its ready YouTube and audio lessons;
// the learner chooses one to practise.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { isApiError } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { EditLessonLink } from '../../app/EditLessonLink';
import { useRole } from '../../app/role';
import { LessonTile } from '../listening/LessonTile';
import listening from '../listening/listening.module.css';
import { CATEGORY_NONE, LibraryFilters, NO_LIBRARY_FILTER, isFilterEmpty } from '../videos/LibraryFilters';
import type { LibraryFilterValue } from '../videos/LibraryFilters';
import {
  CATEGORY_EMPTY,
  LIBRARY_CLOSED,
  NO_MATCH,
  UNCATEGORIZED_ID,
  libraryCategoriesQueryKey,
  libraryCategoryLessonsQueryKey,
} from './libraryQuery';
import styles from './library.module.css';

/** `/library/:categoryId` (`none` = "Chưa phân loại"). */
export function LibraryCategoryPage() {
  const api = useApi();
  const { categoryId = UNCATEGORIZED_ID } = useParams();
  const [filters, setFilters] = useState<LibraryFilterValue>(NO_LIBRARY_FILTER);
  const { isModerator } = useRole();
  const categories = useQuery({
    queryKey: libraryCategoriesQueryKey,
    queryFn: () => api.get('/library/categories'),
  });
  const lessons = useQuery({
    queryKey: libraryCategoryLessonsQueryKey(categoryId, filters),
    queryFn: () =>
      api.get('/videos', {
        query: {
          origin: 'library',
          categoryId,
          level: filters.level ?? undefined,
          tag: filters.tags.length > 0 ? filters.tags : undefined,
        },
      }),
  });

  const name =
    categoryId === UNCATEGORIZED_ID
      ? CATEGORY_NONE
      : (categories.data?.categories.find((c) => c.id === categoryId)?.name ?? 'Chủ đề');
  const closed =
    (categories.isError && isApiError(categories.error) && categories.error.status === 404) ||
    (lessons.isError && isApiError(lessons.error) && lessons.error.status === 404);
  // Only library lessons, in case the api also returns own ones.
  const items = (lessons.data ?? []).filter((v) => v.origin === 'library' && v.status === 'ready');

  return (
    <section>
      <Link to="/library" className={styles.back}>
        ← Thư viện
      </Link>
      <h2 className={styles.categoryTitle}>{name}</h2>
      {!closed && <LibraryFilters value={filters} onChange={setFilters} />}
      {lessons.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {closed && <p className="hint">{LIBRARY_CLOSED}</p>}
      {!closed && lessons.isError && (
        <p role="alert" className="alert-error">
          Không tải được danh sách bài. Hãy thử lại.
        </p>
      )}
      {!closed && lessons.isSuccess && items.length === 0 && (
        <p className="hint">{isFilterEmpty(filters) ? CATEGORY_EMPTY : NO_MATCH}</p>
      )}
      {items.length > 0 && (
        <ul className={listening.grid} aria-label="Bài học">
          {items.map((v) => (
            <LessonTile key={v.id} video={v} from={`/library/${categoryId}`}>
              {/* Moderators only (spec 005 FR-009); `openReports` is sent to moderators only. */}
              {isModerator && v.id && (
                <div className={styles.tileMenu}>
                  <EditLessonLink videoId={v.id} openReports={v.openReports} />
                </div>
              )}
            </LessonTile>
          ))}
        </ul>
      )}
    </section>
  );
}
