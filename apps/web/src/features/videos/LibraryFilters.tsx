// Learner filter bar of a library category (spec 004 US6, FR-035): confirmed level and tags. Only
// the values used by readable library lessons are offered (`GET /library/filters`).
import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Cefr } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import styles from './videos.module.css';

/** Filters sent with `GET /videos`, next to the open category. */
export interface LibraryFilterValue {
  level: Cefr | null;
  tags: string[];
}

export const NO_LIBRARY_FILTER: LibraryFilterValue = { level: null, tags: [] };

export const isFilterEmpty = (f: LibraryFilterValue) => !f.level && f.tags.length === 0;

export const libraryFiltersQueryKey = ['library', 'filters'] as const;

/** ui-text `category.none`. */
export const CATEGORY_NONE = 'Chưa phân loại';

interface Props {
  value: LibraryFilterValue;
  onChange(next: LibraryFilterValue): void;
}

export function LibraryFilters({ value, onChange }: Props) {
  const api = useApi();
  const levelId = useId();
  const filters = useQuery({ queryKey: libraryFiltersQueryKey, queryFn: () => api.get('/library/filters') });
  // 404 = the learner cannot see the library (any more): no filter bar.
  if (!filters.data) return null;
  const { levels, tags } = filters.data;
  if (levels.length === 0 && tags.length === 0 && isFilterEmpty(value)) return null;

  const toggleTag = (tag: string) =>
    onChange({
      ...value,
      tags: value.tags.includes(tag) ? value.tags.filter((t) => t !== tag) : [...value.tags, tag],
    });

  return (
    <fieldset className={styles.libraryFilters}>
      <legend className="field-label">Lọc bài thư viện</legend>
      <div className={styles.filterRow}>
        <div className="field">
          <label className="field-label" htmlFor={levelId}>
            Trình độ
          </label>
          <select
            id={levelId}
            className="input"
            value={value.level ?? ''}
            onChange={(e) => onChange({ ...value, level: (e.target.value || null) as Cefr | null })}
          >
            <option value="">Tất cả</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>
      {tags.length > 0 && (
        <div className={styles.tagList} role="group" aria-label="Thẻ">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={value.tags.includes(tag) ? `${styles.tagChip} ${styles.tagChipOn}` : styles.tagChip}
              aria-pressed={value.tags.includes(tag)}
              onClick={() => toggleTag(tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      )}
      {!isFilterEmpty(value) && (
        <button type="button" className="btn btn-secondary" onClick={() => onChange(NO_LIBRARY_FILTER)}>
          Bỏ lọc
        </button>
      )}
    </fieldset>
  );
}
