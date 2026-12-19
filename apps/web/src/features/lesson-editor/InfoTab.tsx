// "Thông tin bài học" section of the lesson editor (spec 005 US3, FR-010, FR-012, FR-013).
// Title, confirmed level next to the AI estimate, category and tags, with their own Save and
// Discard. It only calls `saveInfo`: the timeline is never sent from here.
//
// The admin `MetaFields` / `LevelSuggestion` need the admin session (`useAdminAuth`), and this
// tab runs in the learner app too, so their small rules are repeated here (same limits as the api,
// spec 004 FR-034).
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Cefr } from '../../api';
import { roleQueryKey } from '../../app/role';
import { editorFailure } from './editorApi';
import { useRegisterSave } from './editorGuard';
import type { EditorApi, EditorFailure, EditorLesson, EditorVideo, SegmentReportCore } from './editorApi';
import styles from './InfoTab.module.css';

export const CEFR_LEVELS: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const MAX_TITLE_LENGTH = 200;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

const CATEGORY_NONE = 'Chưa phân loại';
const LEVEL_NOT_SET = 'Chưa có trình độ';
const TITLE_INVALID = `Tiêu đề phải có từ 1 đến ${MAX_TITLE_LENGTH} ký tự.`;
const SAVED = 'Đã lưu.';

/** Same rule as the api (trim, collapse spaces, lower case), so duplicates are seen at once. */
export const normaliseTag = (tag: string) => tag.trim().replace(/\s+/g, ' ').toLowerCase();

interface InfoDraft {
  title: string;
  cefrLevel: Cefr | null;
  categoryId: string | null;
  tags: string[];
}

const draftOf = (v: EditorVideo): InfoDraft => ({
  title: v.title ?? '',
  cefrLevel: v.cefrLevel,
  categoryId: v.categoryId,
  tags: v.tags,
});

const sameDraft = (a: InfoDraft, b: InfoDraft) =>
  a.title === b.title &&
  a.cefrLevel === b.cefrLevel &&
  a.categoryId === b.categoryId &&
  a.tags.length === b.tags.length &&
  a.tags.every((t, i) => t === b.tags[i]);

const isNewer = (a: string | null, b: string | null) =>
  a !== null && (b === null || new Date(a).getTime() > new Date(b).getTime());

const formatTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
};

function failureText(f: EditorFailure): string {
  switch (f.kind) {
    case 'info_conflict':
      // ui-text "Conflict"; an info conflict carries no saver name (contracts/editor-api.md).
      return `Bài này vừa được sửa lúc ${formatTime(f.savedAt)}. Thay đổi của bạn vẫn còn ở đây; hãy tải lại và làm lại.`;
    case 'not_moderator':
      return 'Bạn không còn quyền sửa bài học.';
    case 'not_found':
      return 'Bài học này không còn tồn tại.';
    default:
      if (f.kind === 'other' && f.code === 'invalid_title') return TITLE_INVALID;
      if (f.kind === 'other' && f.code === 'invalid_tags') {
        return `Mỗi bài có tối đa ${MAX_TAGS} thẻ, mỗi thẻ tối đa ${MAX_TAG_LENGTH} ký tự.`;
      }
      if (f.kind === 'other' && f.code === 'category_not_found') return 'Chủ đề này không còn tồn tại. Hãy chọn chủ đề khác.';
      return 'Chưa lưu được. Hãy thử lại.';
  }
}

export interface InfoTabProps {
  api: EditorApi<SegmentReportCore>;
  videoId: string;
  lesson: EditorLesson;
  onDirtyChange: (dirty: boolean) => void;
}

export function InfoTab({ api, videoId, lesson, onDirtyChange }: InfoTabProps) {
  const ids = useId();
  const queryClient = useQueryClient();
  /** The last saved info: what Discard returns to and where `baseUpdatedAt` comes from. */
  const [base, setBase] = useState<EditorVideo>(lesson.video);
  const [draft, setDraft] = useState<InfoDraft>(() => draftOf(lesson.video));
  const [tagDraft, setTagDraft] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const dirty = !sameDraft(draft, draftOf(base));

  // A reload by the page (for example after a conflict) may bring a newer info: start from it, and
  // keep the moderator's changes if there are any.
  const [seen, setSeen] = useState(lesson.video);
  if (seen !== lesson.video) {
    setSeen(lesson.video);
    if (lesson.video.id !== base.id || isNewer(lesson.video.infoUpdatedAt, base.infoUpdatedAt)) {
      setBase(lesson.video);
      if (!dirty) setDraft(draftOf(lesson.video));
    }
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const options = useQuery({
    queryKey: ['lesson-editor', 'info-options', api.kind],
    queryFn: ({ signal }) =>
      api.infoOptions ? api.infoOptions(signal) : Promise.resolve({ categories: [], tags: [] }),
    enabled: api.infoOptions !== undefined,
  });
  const categories = options.data?.categories ?? [];
  const knownCategory = draft.categoryId === null || categories.some((c) => c.id === draft.categoryId);
  const prefix = normaliseTag(tagDraft);
  const offered =
    prefix.length > 0
      ? (options.data?.tags ?? []).filter((t) => t.startsWith(prefix) && !draft.tags.includes(t))
      : [];

  function change(next: Partial<InfoDraft>) {
    setDraft((d) => ({ ...d, ...next }));
    setSaved(false);
  }

  function addTag(raw: string) {
    const tag = normaliseTag(raw);
    if (!tag) return;
    if (tag.length > MAX_TAG_LENGTH) {
      setTagError(`Mỗi thẻ tối đa ${MAX_TAG_LENGTH} ký tự.`);
      return;
    }
    if (draft.tags.includes(tag)) {
      setTagDraft('');
      return;
    }
    if (draft.tags.length >= MAX_TAGS) {
      setTagError(`Mỗi bài có tối đa ${MAX_TAGS} thẻ.`);
      return;
    }
    setTagError(null);
    setTagDraft('');
    change({ tags: [...draft.tags, tag] });
  }

  function onTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(tagDraft);
    }
  }

  function discard() {
    setDraft(draftOf(base));
    setTagDraft('');
    setTagError(null);
    setTitleError(false);
    setSaveError(null);
    setSaved(false);
  }

  /** Saves the draft; `true` when it is saved (also used by the unsaved-changes dialog, FR-011). */
  async function persist(): Promise<boolean> {
    if (saving) return false;
    if (!dirty) return true;
    const title = draft.title.trim();
    if (title.length === 0 || title.length > MAX_TITLE_LENGTH) {
      setTitleError(true);
      return false;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const next = await api.saveInfo(videoId, {
        baseUpdatedAt: base.infoUpdatedAt,
        title,
        cefrLevel: draft.cefrLevel,
        categoryId: draft.categoryId,
        tags: draft.tags,
      });
      setBase(next);
      setDraft(draftOf(next));
      setSaved(true);
      // Library tiles, filters and the lesson page show the new values (US3 independent test).
      void queryClient.invalidateQueries({ queryKey: ['videos'] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['lesson', videoId] });
      return true;
    } catch (err) {
      const failure = editorFailure(err);
      if (failure.kind === 'not_moderator') void queryClient.invalidateQueries({ queryKey: roleQueryKey });
      setSaveError(failureText(failure));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    void persist();
  }

  // The guard dialog needs a stable handler; it always calls the latest `persist`.
  const persistRef = useRef(persist);
  useEffect(() => {
    persistRef.current = persist;
  });
  const guardSave = useCallback(() => persistRef.current(), []);
  useRegisterSave(guardSave);

  const estimate = base.levelEstimate;
  const off = saving;

  return (
    <form className={styles.form} onSubmit={save} noValidate>
      <div className="field">
        <label className="field-label" htmlFor={`${ids}-title`}>
          Tiêu đề
        </label>
        <input
          id={`${ids}-title`}
          className="input"
          type="text"
          disabled={off}
          value={draft.title}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${ids}-title-error` : undefined}
          onChange={(e) => {
            change({ title: e.target.value });
            setTitleError(false);
          }}
        />
        {titleError && (
          <p id={`${ids}-title-error`} role="alert" className="alert-error">
            {TITLE_INVALID}
          </p>
        )}
      </div>

      <div className={styles.row}>
        <div className="field">
          <label className="field-label" htmlFor={`${ids}-level`}>
            Trình độ (CEFR)
          </label>
          <select
            id={`${ids}-level`}
            className="input"
            disabled={off}
            value={draft.cefrLevel ?? ''}
            onChange={(e) => change({ cefrLevel: (e.target.value || null) as Cefr | null })}
          >
            <option value="">{LEVEL_NOT_SET}</option>
            {CEFR_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
        {estimate && (
          <section className={styles.estimate} aria-labelledby={`${ids}-estimate`}>
            <h2 id={`${ids}-estimate`} className={styles.estimateTitle}>
              AI ước lượng: {estimate.level}
            </h2>
            {estimate.reasons.length > 0 && (
              <ul aria-label="Lý do" className={styles.reasons}>
                {estimate.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={off || draft.cefrLevel === estimate.level}
              onClick={() => change({ cefrLevel: estimate.level })}
            >
              Dùng trình độ này
            </button>
          </section>
        )}
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-category`}>
          Chủ đề
        </label>
        <select
          id={`${ids}-category`}
          className="input"
          disabled={off}
          value={draft.categoryId ?? ''}
          onChange={(e) => change({ categoryId: e.target.value || null })}
        >
          <option value="">{CATEGORY_NONE}</option>
          {!knownCategory && draft.categoryId && <option value={draft.categoryId}>…</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-tag`}>
          Thẻ
        </label>
        <div className={styles.row}>
          <input
            id={`${ids}-tag`}
            className="input"
            type="text"
            list={`${ids}-tag-options`}
            autoComplete="off"
            disabled={off}
            value={tagDraft}
            aria-invalid={tagError ? true : undefined}
            aria-describedby={tagError ? `${ids}-tag-error` : `${ids}-tag-hint`}
            onChange={(e) => {
              setTagDraft(e.target.value);
              setTagError(null);
            }}
            onKeyDown={onTagKey}
          />
          <datalist id={`${ids}-tag-options`}>
            {offered.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <button type="button" className="btn btn-secondary" disabled={off} onClick={() => addTag(tagDraft)}>
            Thêm thẻ
          </button>
        </div>
        <p id={`${ids}-tag-hint`} className="hint">
          Tối đa {MAX_TAGS} thẻ, mỗi thẻ tối đa {MAX_TAG_LENGTH} ký tự.
        </p>
        {tagError && (
          <p id={`${ids}-tag-error`} role="alert" className="alert-error">
            {tagError}
          </p>
        )}
        {draft.tags.length > 0 && (
          <ul className={styles.tagList} aria-label="Thẻ của bài">
            {draft.tags.map((t) => (
              <li key={t} className={styles.tagChip}>
                {t}{' '}
                <button
                  type="button"
                  className={styles.tagRemove}
                  aria-label={`Bỏ thẻ ${t}`}
                  disabled={off}
                  onClick={() => change({ tags: draft.tags.filter((x) => x !== t) })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {saveError && (
        <p role="alert" className="alert-error">
          {saveError}
        </p>
      )}
      {saved && !dirty && (
        <p role="status" className="alert-success">
          {SAVED}
        </p>
      )}
      <div className={styles.actions}>
        <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
          Lưu
        </button>
        <button type="button" className="btn btn-secondary" disabled={!dirty || saving} onClick={discard}>
          Bỏ thay đổi
        </button>
      </div>
    </form>
  );
}
