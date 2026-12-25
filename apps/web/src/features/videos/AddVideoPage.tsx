// Add a lesson (in a modal of "File của tôi", fast 20261217-223000): a YouTube link (spec 001 US1) or one audio
// file (spec 002 US5), with the daily quota and the length/size limits of spec 004 US2.
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { isApiError, problemCode, problemMember } from '../../api';
import type { MyCategory, MyLimits, Video } from '../../api';
import { Modal } from '../../app/Modal';
import { useApi } from '../../app/auth/AuthContext';
import { NO_CATEGORY_LABEL } from './myCategories';
import { limitsQueryKey, quotaLine, videoListQueryKey, videosQueryKey } from './videosQuery';
import styles from './videos.module.css';

/** Same limit as `POST /videos` in the API contract. */
const URL_MAX_LENGTH = 2048;

/** ui-text `quota.reached`. */
export const quotaReachedMessage = (n: number) =>
  `Bạn chỉ thêm được ${n} bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam).`;

/** ui-text messages of the audio upload (spec 004 contracts/ui-text.md). */
export const AUDIO_TEXT = {
  tooLarge: (mb: number) => `File này lớn hơn ${mb} MB.`,
  tooLong: (m: number) => `Audio này dài hơn ${m} phút.`,
  notAudio: 'Đây không phải file audio được hỗ trợ.',
  duplicate: 'Bạn đã có bài học từ audio này.',
  unavailable: 'Hiện chưa thể tải lên. Vui lòng thử lại sau.',
  inProgress: 'Bạn đang tải lên một file khác. Hãy chờ file đó xong.',
  busy: 'Máy chủ đang bận. Hãy thử lại sau ít phút.',
} as const;

/** Formats of spec 002 FR-003 (MP3, M4A, WAV, AAC, OGG, FLAC); the api checks the bytes. */
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'mp4', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac'] as const;
const AUDIO_ACCEPT = ['audio/*', ...AUDIO_EXTENSIONS.map((e) => `.${e}`)].join(',');

/** Shared add errors: daily quota and too many waiting lessons (spec 003 FR-043, 004 FR-022). */
function commonAddError(err: unknown): string | null {
  const code = problemCode(err);
  if (code === 'quota_reached') {
    const quota = Number(problemMember(err, 'quota'));
    return quotaReachedMessage(Number.isFinite(quota) ? quota : 1);
  }
  if (code === 'too_many_waiting') {
    const limit = Number(problemMember(err, 'limit')) || 3;
    return `Bạn đang có ${limit} video chờ xử lý. Hãy thêm video mới khi một video đã sẵn sàng.`;
  }
  return null;
}

function addErrorMessage(err: unknown): string {
  const common = commonAddError(err);
  if (common) return common;
  if (isApiError(err) && err.status === 422) {
    return err.detail ?? 'Link này không phải video YouTube hợp lệ.';
  }
  return 'Không thêm được video. Hãy thử lại.';
}

function uploadErrorMessage(err: unknown, limits: MyLimits | undefined): string {
  const common = commonAddError(err);
  if (common) return common;
  const code = problemCode(err);
  if (code === 'file_too_large' || (isApiError(err) && err.status === 413)) {
    return AUDIO_TEXT.tooLarge(limits?.maxAudioMb ?? 50);
  }
  if (code === 'too_long') return AUDIO_TEXT.tooLong(limits?.maxAudioMin ?? 30);
  if (code === 'not_audio') return AUDIO_TEXT.notAudio;
  if (code === 'one_file_only') return 'Mỗi lần chỉ tải lên được một file.';
  if (code === 'duplicate_audio') return AUDIO_TEXT.duplicate;
  if (code === 'upload_in_progress') return AUDIO_TEXT.inProgress;
  if (code === 'upload_busy') return AUDIO_TEXT.busy;
  if (isApiError(err) && err.status === 503) return AUDIO_TEXT.unavailable;
  return 'Không tải lên được file. Hãy thử lại.';
}

/** True when the name or the browser's type says audio (spec 002 FR-003). */
export function looksLikeAudio(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type.startsWith('audio/')) return true;
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  return file.name.includes('.') && (AUDIO_EXTENSIONS as readonly string[]).includes(ext);
}

/** Refusal before the upload starts (spec 002 FR-014): quota, size, type; else null. */
export function precheckAudio(file: Pick<File, 'name' | 'type' | 'size'>, limits: MyLimits | undefined) {
  if (limits && limits.dailyLessonQuota !== null && limits.usedToday >= limits.dailyLessonQuota) {
    return quotaReachedMessage(limits.dailyLessonQuota);
  }
  if (limits && file.size > limits.maxAudioMb * 1024 * 1024) return AUDIO_TEXT.tooLarge(limits.maxAudioMb);
  if (!looksLikeAudio(file)) return AUDIO_TEXT.notAudio;
  return null;
}

function useLimits() {
  const api = useApi();
  return useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
}

/** Quota line and the limits of the chosen tab, shown before adding (spec 004 FR-022). */
function LimitsLine({ tab }: { tab: Tab }) {
  const limits = useLimits();
  if (!limits.data) return null;
  const l = limits.data;
  return (
    <p className="hint" data-testid="quota-line">
      {quotaLine(l)} ·{' '}
      {tab === 'youtube'
        ? `Video dài tối đa ${l.maxYoutubeMin} phút.`
        : `File tối đa ${l.maxAudioMb} MB, dài tối đa ${l.maxAudioMin} phút.`}
    </p>
  );
}

/** Puts a new own lesson at the top of the lists that contain own lessons. */
function useShowNewLesson() {
  const queryClient = useQueryClient();
  return (video: Video) => {
    for (const origin of ['all', 'mine'] as const) {
      queryClient.setQueryData<Video[]>(videoListQueryKey(origin), (old) => (old ? [video, ...old] : old));
    }
    void queryClient.invalidateQueries({ queryKey: videosQueryKey });
  };
}

interface FormProps {
  /** The lesson is in the list: the modal closes and the page shows this note. */
  onAdded(notice: string): void;
}

/** ui-text: the lesson was added but its category was not saved (fast 20261226-062710). */
const CATEGORY_NOT_SAVED = 'Chưa lưu được chủ đề. Hãy chọn chủ đề trên bài học.';

/** A form of the modal: the chosen own category, '' for none. */
type AddFormProps = FormProps & { categoryId: string };

/**
 * Puts the added lesson into the chosen category (a second call: adding itself is unchanged).
 * False when that failed; the lesson stays without the category.
 */
function useSaveCategory() {
  const api = useApi();
  const queryClient = useQueryClient();
  return async (video: Video, categoryId: string): Promise<boolean> => {
    if (!categoryId || !video.id) return true;
    try {
      await api.put('/videos/{id}/category', { params: { id: video.id }, body: { categoryId } });
      return true;
    } catch {
      return false;
    } finally {
      void queryClient.invalidateQueries({ queryKey: videosQueryKey });
    }
  };
}

function YoutubeForm({ onAdded, categoryId }: AddFormProps) {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const showNew = useShowNewLesson();
  const saveCategory = useSaveCategory();
  const inputId = useId();
  const errorId = useId();
  const [url, setUrl] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: async (value: string) => {
      const res = await api.postWithStatus('/videos', { body: { url: value } });
      return { ...res, saved: await saveCategory(res.body, categoryId) };
    },
    onSuccess: ({ status, body: video, saved }) => {
      // 200 = already added (no new job, F-02); 201 = new video queued.
      const known = status === 200;
      const note = (text: string) => onAdded(saved ? text : `${text} ${CATEGORY_NOT_SAVED}`);
      if (known && video.status === 'ready' && video.id && saved) {
        void navigate(`/videos/${video.id}`);
        return;
      }
      if (known) {
        void queryClient.invalidateQueries({ queryKey: videosQueryKey });
        note('Video này đã có trong danh sách.');
      } else {
        showNew(saved && categoryId ? { ...video, myCategoryId: categoryId } : video);
        note('Đã thêm video. Video sẽ được xử lý ở lần chạy tiếp theo của worker.');
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: limitsQueryKey }),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = url.trim();
    if (!value) {
      setInputError('Hãy dán link video YouTube.');
      return;
    }
    setInputError(null);
    add.mutate(value);
  }

  const errorText = inputError ?? (add.isError ? addErrorMessage(add.error) : null);
  const invalid = Boolean(inputError) || (isApiError(add.error) && add.error.status === 422);

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Thêm từ link YouTube">
      {errorText && (
        <p id={errorId} role="alert" className="alert-error">
          {errorText}
        </p>
      )}
      <div className={styles.addRow}>
        <div className={`field ${styles.urlField}`}>
          <label className="field-label" htmlFor={inputId}>
            Link YouTube
          </label>
          <input
            id={inputId}
            className="input"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setInputError(null);
              if (add.isError) add.reset();
            }}
            maxLength={URL_MAX_LENGTH}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://www.youtube.com/watch?v=…"
            aria-invalid={invalid ? true : undefined}
            aria-describedby={errorText ? errorId : undefined}
          />
        </div>
        <button type="submit" className="btn" disabled={add.isPending}>
          {add.isPending ? 'Đang thêm…' : 'Thêm video'}
        </button>
      </div>
    </form>
  );
}

/** One audio file → a new own lesson (spec 002 US5): checks first, then upload with progress. */
function AudioForm({ onAdded, onUploading, categoryId }: AddFormProps & { onUploading(uploading: boolean): void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const limits = useLimits();
  const showNew = useShowNewLesson();
  const saveCategory = useSaveCategory();
  const inputId = useId();
  const errorId = useId();
  const progressId = useId();
  const abort = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  // Leaving the page stops an upload in flight (the api then keeps nothing, FR-019).
  useEffect(() => () => abort.current?.abort(), []);

  const upload = useMutation({
    mutationFn: async (f: File) => {
      const controller = new AbortController();
      abort.current = controller;
      setProgress(0);
      onUploading(true);
      const video = await api.uploadAudio(f, setProgress, controller.signal);
      return { video, saved: await saveCategory(video, categoryId) };
    },
    onSuccess: ({ video, saved }) => {
      showNew(saved && categoryId ? { ...video, myCategoryId: categoryId } : video);
      const text = 'Đã tải lên. Bài học sẽ được xử lý ở lần chạy tiếp theo của worker.';
      onAdded(saved ? text : `${text} ${CATEGORY_NOT_SAVED}`);
    },
    onError: (err) => {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setNotice('Đã hủy tải lên.');
        return;
      }
      setError(uploadErrorMessage(err, limits.data));
    },
    onSettled: () => {
      abort.current = null;
      onUploading(false);
      void queryClient.invalidateQueries({ queryKey: limitsQueryKey });
    },
  });

  function choose(f: File | null) {
    setNotice(null);
    setFile(f);
    setError(f ? precheckAudio(f, limits.data) : null);
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice(null);
    if (!file) {
      setError('Hãy chọn một file audio.');
      return;
    }
    const refused = precheckAudio(file, limits.data);
    setError(refused);
    if (!refused) upload.mutate(file);
  }

  const percent = Math.round(progress * 100);
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Thêm từ file audio">
      {error && (
        <p id={errorId} role="alert" className="alert-error">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="alert-success">
          {notice}
        </p>
      )}
      <div className={styles.addRow}>
        <div className={`field ${styles.urlField}`}>
          <label className="field-label" htmlFor={inputId}>
            File audio
          </label>
          <input
            id={inputId}
            className="input"
            type="file"
            accept={AUDIO_ACCEPT}
            disabled={upload.isPending}
            onChange={(e) => choose(e.target.files?.[0] ?? null)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </div>
        {upload.isPending ? (
          <button type="button" className="btn btn-secondary" onClick={() => abort.current?.abort()}>
            Hủy tải lên
          </button>
        ) : (
          <button type="submit" className="btn" disabled={Boolean(error)}>
            Tải lên
          </button>
        )}
      </div>
      {upload.isPending && (
        <div className={styles.upload}>
          <label htmlFor={progressId} className="hint">
            Đang tải lên… {percent}%
          </label>
          <progress id={progressId} max={100} value={percent} />
        </div>
      )}
    </form>
  );
}

type Tab = 'youtube' | 'audio';

const TABS: { id: Tab; label: string }[] = [
  { id: 'youtube', label: 'Từ link YouTube' },
  { id: 'audio', label: 'Từ file audio' },
];

interface AddLessonModalProps extends FormProps {
  onClose(): void;
  categories: MyCategory[];
  /** The category shown in the list when the modal opens, '' for none. */
  initialCategoryId: string;
}

/** "Thêm bài học": a modal with the "YouTube link" and "Audio file" tabs, quota and limits. */
export function AddLessonModal({ onClose, onAdded, categories, initialCategoryId }: AddLessonModalProps) {
  const baseId = useId();
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [tab, setTab] = useState<Tab>('youtube');
  // Closing the modal would stop the upload: the learner cancels it first.
  const [uploading, setUploading] = useState(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ youtube: null, audio: null });

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? TABS.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    const id = TABS[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  return (
    <Modal title="Thêm bài học" onClose={onClose} locked={uploading}>
      <div role="tablist" aria-label="Cách thêm bài học" className={styles.tabs}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`${baseId}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? `${styles.tab} ${styles.tabActive}` : styles.tab}
            onClick={() => setTab(t.id)}
            onKeyDown={onTabKey}
          >
            {t.label}
          </button>
        ))}
      </div>
      <LimitsLine tab={tab} />
      {categories.length > 0 && (
        <div className="field">
          <label className="field-label" htmlFor={`${baseId}-category`}>
            Chủ đề
          </label>
          <select
            id={`${baseId}-category`}
            className="input"
            value={categoryId}
            disabled={uploading}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{NO_CATEGORY_LABEL}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {/* Both panels stay mounted, so an upload goes on while the other tab is shown. */}
      {TABS.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${baseId}-panel-${t.id}`}
          aria-labelledby={`${baseId}-tab-${t.id}`}
          hidden={tab !== t.id}
        >
          {t.id === 'youtube' ? (
            <YoutubeForm onAdded={onAdded} categoryId={categoryId} />
          ) : (
            <AudioForm onAdded={onAdded} onUploading={setUploading} categoryId={categoryId} />
          )}
        </div>
      ))}
    </Modal>
  );
}
