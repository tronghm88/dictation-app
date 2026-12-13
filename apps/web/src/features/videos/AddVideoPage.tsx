// Add a lesson from a YouTube link (spec 001 US1) with the daily quota of spec 004 US2.
// Rendered on the lesson list page; the "Audio file" tab of spec 002 US5 comes later.
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { isApiError, problemCode, problemMember } from '../../api';
import type { Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { limitsQueryKey, quotaLine, videoListQueryKey, videosQueryKey } from './videosQuery';
import styles from './videos.module.css';

/** Same limit as `POST /videos` in the API contract. */
const URL_MAX_LENGTH = 2048;

/** ui-text `quota.reached`. */
export const quotaReachedMessage = (n: number) =>
  `Bạn chỉ thêm được ${n} bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam).`;

function addErrorMessage(err: unknown): string {
  const code = problemCode(err);
  if (code === 'quota_reached') {
    const quota = Number(problemMember(err, 'quota'));
    return quotaReachedMessage(Number.isFinite(quota) ? quota : 1);
  }
  if (code === 'too_many_waiting') {
    const limit = Number(problemMember(err, 'limit')) || 3;
    return `Bạn đang có ${limit} video chờ xử lý. Hãy thêm video mới khi một video đã sẵn sàng.`;
  }
  if (isApiError(err) && err.status === 422) {
    return err.detail ?? 'Link này không phải video YouTube hợp lệ.';
  }
  return 'Không thêm được video. Hãy thử lại.';
}

/** Quota line and length limit shown before adding (spec 004 FR-022, ui-text `/videos/new`). */
function LimitsLine() {
  const api = useApi();
  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  if (!limits.data) return null;
  return (
    <p className="hint" data-testid="quota-line">
      {quotaLine(limits.data)} · Video dài tối đa {limits.data.maxYoutubeMin} phút.
    </p>
  );
}

export function AddVideoForm() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const inputId = useId();
  const errorId = useId();
  const [url, setUrl] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (value: string) => api.postWithStatus('/videos', { body: { url: value } }),
    onSuccess: ({ status, body: video }) => {
      // 200 = already added (no new job, F-02); 201 = new video queued.
      const known = status === 200;
      setUrl('');
      if (known && video.status === 'ready' && video.id) {
        void navigate(`/videos/${video.id}`);
        return;
      }
      if (known) {
        setNotice('Video này đã có trong danh sách.');
      } else {
        setNotice('Đã thêm video. Video sẽ được xử lý ở lần chạy tiếp theo của worker.');
        // A new own lesson: show it at once in the lists that contain own lessons.
        for (const origin of ['all', 'mine'] as const) {
          queryClient.setQueryData<Video[]>(videoListQueryKey(origin), (old) =>
            old ? [video, ...old] : old,
          );
        }
      }
      void queryClient.invalidateQueries({ queryKey: videosQueryKey });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: limitsQueryKey }),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = url.trim();
    setNotice(null);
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
    <form className={styles.addForm} onSubmit={onSubmit} noValidate aria-labelledby="add-video-title">
      <h2 id="add-video-title">Thêm video</h2>
      <LimitsLine />
      {errorText && (
        <p id={errorId} role="alert" className="alert-error">
          {errorText}
        </p>
      )}
      {notice && !errorText && (
        <p role="status" className="alert-success">
          {notice}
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
              setNotice(null);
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
