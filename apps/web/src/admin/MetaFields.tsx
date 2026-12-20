// Category, confirmed level and tags of a library lesson (spec 004 US6, FR-033, FR-034). Used by
// the library lesson page and the approve form of a suggestion.
import { useEffect, useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminCategory, Cefr, LibraryMetaRequest } from './adminClient';
import { Icon } from './ui/Icon';
import ui from './ui/ui.module.css';
import styles from './admin.module.css';
import local from './MetaFields.module.css';

export const CEFR_LEVELS: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

/** ui-text `category.none` and `level.notSet`. */
export const CATEGORY_NONE = 'Chưa phân loại';
export const LEVEL_NOT_SET = 'Chưa có trình độ';

export const categoriesQueryKey = ['admin', 'categories'] as const;

export type MetaValue = LibraryMetaRequest;

/** Same rule as the api (trim, collapse spaces, lower case), so duplicates are seen at once. */
export const normaliseTag = (tag: string) => tag.trim().replace(/\s+/g, ' ').toLowerCase();

export function useCategories() {
  const { client } = useAdminAuth();
  return useQuery({
    queryKey: categoriesQueryKey,
    queryFn: () => client.get<{ items: AdminCategory[] }>('/categories'),
  });
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

interface Props {
  value: MetaValue;
  onChange(next: MetaValue): void;
  disabled?: boolean;
}

export function MetaFields({ value, onChange, disabled }: Props) {
  const { client } = useAdminAuth();
  const ids = useId();
  const categories = useCategories();
  const [draft, setDraft] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const prefix = useDebounced(normaliseTag(draft), 250);
  // Existing tags that start with the typed text (FR-034, US6 scenario 3).
  const suggestions = useQuery({
    queryKey: ['admin', 'tags', prefix],
    queryFn: () => client.get<{ items: string[] }>('/tags', { prefix }),
    enabled: prefix.length > 0,
  });
  const offered = (suggestions.data?.items ?? []).filter((t) => !value.tags.includes(t));

  function addTag(raw: string) {
    const tag = normaliseTag(raw);
    if (!tag) return;
    if (tag.length > MAX_TAG_LENGTH) {
      setTagError(`Mỗi thẻ tối đa ${MAX_TAG_LENGTH} ký tự.`);
      return;
    }
    if (value.tags.includes(tag)) {
      setDraft('');
      return;
    }
    if (value.tags.length >= MAX_TAGS) {
      setTagError(`Mỗi bài có tối đa ${MAX_TAGS} thẻ.`);
      return;
    }
    setTagError(null);
    setDraft('');
    onChange({ ...value, tags: [...value.tags, tag] });
  }

  function onTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(draft);
    }
  }

  const categoryList = categories.data?.items ?? [];
  const known = value.categoryId === null || categoryList.some((c) => c.id === value.categoryId);

  return (
    <div className={styles.metaFields}>
      <div className={ui.formGrid}>
        <div className="field">
          <label className="field-label" htmlFor={`${ids}-category`}>
            Chủ đề
          </label>
          <select
            id={`${ids}-category`}
            className="input"
            disabled={disabled}
            value={value.categoryId ?? ''}
            onChange={(e) => onChange({ ...value, categoryId: e.target.value || null })}
          >
            <option value="">{CATEGORY_NONE}</option>
            {!known && value.categoryId && <option value={value.categoryId}>…</option>}
            {categoryList.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${ids}-level`}>
            Trình độ
          </label>
          <select
            id={`${ids}-level`}
            className="input"
            disabled={disabled}
            value={value.cefrLevel ?? ''}
            onChange={(e) => onChange({ ...value, cefrLevel: (e.target.value || null) as Cefr | null })}
          >
            <option value="">{LEVEL_NOT_SET}</option>
            {CEFR_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor={`${ids}-tag`}>
          Thẻ (tối đa {MAX_TAGS})
        </label>
        <div className={local.tagRow}>
          <input
            id={`${ids}-tag`}
            className="input"
            type="text"
            list={`${ids}-tag-options`}
            maxLength={MAX_TAG_LENGTH + 20}
            autoComplete="off"
            disabled={disabled}
            value={draft}
            aria-invalid={tagError ? true : undefined}
            aria-describedby={tagError ? `${ids}-tag-error` : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setTagError(null);
            }}
            onKeyDown={onTagKey}
          />
          <datalist id={`${ids}-tag-options`} data-testid="tag-options">
            {offered.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={disabled}
            onClick={() => addTag(draft)}
          >
            <Icon name="plus" size={16} />
            Thêm thẻ
          </button>
        </div>
        {tagError && (
          <p id={`${ids}-tag-error`} role="alert" className="alert-error">
            {tagError}
          </p>
        )}
        {offered.length > 0 && (
          <div className={styles.tagList} role="group" aria-label="Thẻ đã có">
            {offered.map((t) => (
              <button
                key={t}
                type="button"
                className={styles.tagChip}
                disabled={disabled}
                onClick={() => addTag(t)}
              >
                + {t}
              </button>
            ))}
          </div>
        )}
        {value.tags.length > 0 && (
          <ul className={styles.tagList} aria-label="Thẻ của bài">
            {value.tags.map((t) => (
              <li key={t} className={styles.tagChip}>
                {t}{' '}
                <button
                  type="button"
                  className={`${styles.tagRemove} ${local.tagRemove}`}
                  aria-label={`Bỏ thẻ ${t}`}
                  disabled={disabled}
                  onClick={() => onChange({ ...value, tags: value.tags.filter((x) => x !== t) })}
                >
                  <Icon name="x" size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
