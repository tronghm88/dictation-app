import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { isApiError, problemCode, problemMember } from '../../api';
import type { Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import styles from './videos.module.css';

export const videosQueryKey = ['videos'] as const;

/**
 * How often the list is reloaded while a video is queued or processing. The worker runs about
 * once per hour, so a short interval only makes a change visible sooner; it stops when nothing
 * is pending.
 */
export const VIDEO_LIST_POLL_MS = 15_000;

/** Same limit as `POST /videos` in the API contract. */
const URL_MAX_LENGTH = 2048;

type VideoStatus = NonNullable<Video['status']>;

const PENDING_STATUSES: ReadonlySet<VideoStatus> = new Set<VideoStatus>(['queued', 'processing']);

const STATUS_LABELS: Record<VideoStatus, string> = {
  queued: 'Đang chờ',
  processing: 'Đang xử lý',
  ready: 'Sẵn sàng',
  failed: 'Lỗi',
};

/** `refetchInterval` for the list: poll only while some video is still pending. */
export function videoListPollInterval(videos: readonly Video[] | undefined): number | false {
  return videos?.some((v) => v.status !== undefined && PENDING_STATUSES.has(v.status))
    ? VIDEO_LIST_POLL_MS
    : false;
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function formatDate(value: string | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : dateFormat.format(d);
}

/** 605 → "10:05", 3725 → "1:02:05". */
function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const videoTitle = (v: Video) => v.title || v.youtubeId || 'Video';

function addErrorMessage(err: unknown): string {
  if (problemCode(err) === 'too_many_waiting') {
    const limit = Number(problemMember(err, 'limit')) || 3;
    return `Bạn đang có ${limit} video chờ xử lý. Hãy thêm video mới khi một video đã sẵn sàng.`;
  }
  if (isApiError(err) && err.status === 422) {
    return err.detail ?? 'Link này không phải video YouTube hợp lệ.';
  }
  return 'Không thêm được video. Hãy thử lại.';
}

function AddVideoForm() {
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
        queryClient.setQueryData<Video[]>(videosQueryKey, (old) => [video, ...(old ?? [])]);
      }
      void queryClient.invalidateQueries({ queryKey: videosQueryKey });
    },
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

function VideoRow({ video }: { video: Video }) {
  const title = videoTitle(video);
  const status = video.status;
  const duration = formatDuration(video.durationS);
  const added = formatDate(video.createdAt);
  const meta = [duration, added ? `Thêm lúc ${added}` : null].filter(Boolean).join(' · ');

  return (
    <li className={styles.item}>
      <div className={styles.info}>
        <span className={styles.title}>{title}</span>
        {meta && <span className="hint">{meta}</span>}
        {video.lastError && (
          <p className={styles.lastError}>
            {status === 'failed' ? 'Lý do lỗi: ' : 'Lỗi lần trước: '}
            {video.lastError}
          </p>
        )}
      </div>
      <div className={styles.side}>
        {status && <span className={`${styles.badge} ${styles[status]}`}>{STATUS_LABELS[status]}</span>}
        {status === 'ready' && video.id && (
          <Link
            to={`/videos/${video.id}`}
            className={`btn ${styles.open}`}
            aria-label={`Mở bài học: ${title}`}
          >
            Mở bài học
          </Link>
        )}
      </div>
    </li>
  );
}

function VideoList() {
  const api = useApi();
  const videos = useQuery({
    queryKey: videosQueryKey,
    queryFn: () => api.get('/videos'),
    refetchInterval: (query) => videoListPollInterval(query.state.data),
  });

  return (
    <section aria-labelledby="video-list-title">
      <h2 id="video-list-title">Danh sách video</h2>
      {videos.isPending && <p role="status">Đang tải…</p>}
      {videos.isError && (
        <p role="alert" className="alert-error">
          Không tải được danh sách video.
        </p>
      )}
      {videos.isSuccess && videos.data.length === 0 && (
        <p className="hint">Chưa có video nào. Hãy dán link YouTube ở trên.</p>
      )}
      {videos.isSuccess && videos.data.length > 0 && (
        <ul className={styles.list}>
          {videos.data.map((video, i) => (
            <VideoRow key={video.id ?? i} video={video} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Videos: add a YouTube link and follow each video's status (US1, FR-010..FR-012). */
export function VideoListPage() {
  return (
    <section className={styles.page}>
      <h1>Video</h1>
      <AddVideoForm />
      <VideoList />
    </section>
  );
}
