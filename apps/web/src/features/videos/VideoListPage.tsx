import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { problemCode } from '../../api';
import type { JobStage, MyLimits, Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { AddVideoForm } from './AddVideoPage';
import { limitsQueryKey, videoListQueryKey, videosQueryKey } from './videosQuery';
import type { OriginFilter } from './videosQuery';
import styles from './videos.module.css';

export { videosQueryKey };

/**
 * How often the list is reloaded while a lesson is queued or processing (spec 004 FR-028: the
 * stage and queue position update without a reload). It stops when nothing is pending.
 */
export const VIDEO_LIST_POLL_MS = 10_000;

type VideoStatus = NonNullable<Video['status']>;

const PENDING_STATUSES: ReadonlySet<VideoStatus> = new Set<VideoStatus>(['queued', 'processing']);

const STATUS_LABELS: Record<VideoStatus, string> = {
  queued: 'Đang chờ',
  processing: 'Đang xử lý',
  ready: 'Sẵn sàng',
  failed: 'Lỗi',
};

/** ui-text `label.library` / `label.mine`. */
const ORIGIN_LABELS = { library: 'Thư viện', mine: 'Của tôi' } as const;

/** Worker steps for ui-text `stage.*` ("Đang xử lý: chép lời / dịch / …"). */
const STAGE_LABELS: Record<Exclude<JobStage, 'waiting'>, string> = {
  checking: 'kiểm tra',
  downloading: 'tải về',
  transcribing: 'chép lời',
  aligning: 'căn thời gian',
  splitting: 'chia câu',
  translating: 'dịch',
  vocabulary: 'tìm từ vựng',
  estimating_level: 'ước lượng trình độ',
  uploading_audio: 'lưu audio',
};

const CANCEL_CONFIRM = 'Hủy bài này? Bạn có thể thêm bài khác trong hôm nay.';
const CANCEL_STARTED = 'Bài đã bắt đầu xử lý, không thể hủy nữa.';

/** `refetchInterval` for the list: poll only while some video is still pending. */
export function videoListPollInterval(videos: readonly Video[] | undefined): number | false {
  return videos?.some((v) => v.status !== undefined && PENDING_STATUSES.has(v.status))
    ? VIDEO_LIST_POLL_MS
    : false;
}

/** Stage of a lesson that is not ready yet (spec 004 FR-028), or null. */
export function progressText(video: Video): string | null {
  const p = video.progress;
  if (!p || video.status === undefined || !PENDING_STATUSES.has(video.status)) return null;
  if (p.stage === 'waiting') {
    if (p.capReached) {
      return 'Đang chờ: hôm nay đã đạt giới hạn xử lý. Bài của bạn sẽ bắt đầu vào ngày mai.';
    }
    // queuePosition is 1-based (1 = next to start); the text counts the lessons before it.
    return p.queuePosition === null ? null : `Đang chờ: còn ${p.queuePosition - 1} bài trước bài của bạn.`;
  }
  return `Đang xử lý: ${STAGE_LABELS[p.stage]}`;
}

/** Reason of a failed lesson: the ui-text message of a known `errorCode`, else `lastError`. */
function failureText(video: Video, limits: MyLimits | undefined): string | null | undefined {
  if (video.errorCode === 'too_long' && limits) {
    return video.source === 'audio'
      ? `Audio này dài hơn ${limits.maxAudioMin} phút.`
      : `Video này dài hơn ${limits.maxYoutubeMin} phút.`;
  }
  if (video.errorCode === 'not_audio') return 'Đây không phải file audio được hỗ trợ.';
  return video.lastError;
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

interface VideoRowProps {
  video: Video;
  limits: MyLimits | undefined;
  onCancel(video: Video): void;
}

function VideoRow({ video, limits, onCancel }: VideoRowProps) {
  const title = videoTitle(video);
  const status = video.status;
  const duration = formatDuration(video.durationS);
  const added = formatDate(video.createdAt);
  const meta = [duration, added ? `Thêm lúc ${added}` : null].filter(Boolean).join(' · ');
  const progress = progressText(video);
  const failure = status === 'failed' ? failureText(video, limits) : video.lastError;

  return (
    <li className={styles.item}>
      <div className={styles.info}>
        <span className={styles.title}>{title}</span>
        {meta && <span className="hint">{meta}</span>}
        {progress && (
          <span className={styles.progress} data-testid="lesson-progress">
            {progress}
          </span>
        )}
        {failure && (
          <p className={styles.lastError}>
            {status === 'failed' ? 'Lý do lỗi: ' : 'Lỗi lần trước: '}
            {failure}
          </p>
        )}
      </div>
      <div className={styles.side}>
        {video.origin && (
          <span className={`${styles.badge} ${styles.origin}`} data-origin={video.origin}>
            {ORIGIN_LABELS[video.origin]}
          </span>
        )}
        {status && <span className={`${styles.badge} ${styles[status]}`}>{STATUS_LABELS[status]}</span>}
        {video.cancellable && video.id && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-label={`Hủy bài: ${title}`}
            onClick={() => onCancel(video)}
          >
            Hủy
          </button>
        )}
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
  const queryClient = useQueryClient();
  const filterId = useId();
  const [origin, setOrigin] = useState<OriginFilter>('all');
  const [confirm, setConfirm] = useState<Video | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  const videos = useQuery({
    queryKey: videoListQueryKey(origin),
    queryFn: () => api.get('/videos', origin === 'all' ? {} : { query: { origin } }),
    refetchInterval: (query) => videoListPollInterval(query.state.data),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelVideo(id),
    onSuccess: () => setCancelError(null),
    onError: (err) =>
      setCancelError(
        problemCode(err) === 'already_started' ? CANCEL_STARTED : 'Không hủy được bài. Hãy thử lại.',
      ),
    onSettled: () => {
      setConfirm(null);
      void queryClient.invalidateQueries({ queryKey: videosQueryKey });
      void queryClient.invalidateQueries({ queryKey: limitsQueryKey });
    },
  });

  // The filter is offered when the learner can see the library, or already sees library lessons
  // (a lesson moved from them shows "Thư viện" even without access, spec 004 FR-009a).
  const libraryVisible = Boolean(limits.data?.libraryEnabled && limits.data.libraryAccess);
  const showFilter =
    libraryVisible || origin !== 'all' || Boolean(videos.data?.some((v) => v.origin === 'library'));

  return (
    <section aria-labelledby="video-list-title">
      <h2 id="video-list-title">Danh sách video</h2>
      {showFilter && (
        <div className={`field ${styles.filter}`}>
          <label className="field-label" htmlFor={filterId}>
            Hiển thị
          </label>
          <select
            id={filterId}
            className="input"
            value={origin}
            onChange={(e) => setOrigin(e.target.value as OriginFilter)}
          >
            <option value="all">Tất cả</option>
            <option value="mine">{ORIGIN_LABELS.mine}</option>
            <option value="library">{ORIGIN_LABELS.library}</option>
          </select>
        </div>
      )}
      {cancelError && (
        <p role="alert" className="alert-error">
          {cancelError}
        </p>
      )}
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
            <VideoRow
              key={video.id ?? i}
              video={video}
              limits={limits.data}
              onCancel={(v) => {
                setCancelError(null);
                setConfirm(v);
              }}
            />
          ))}
        </ul>
      )}
      {confirm && (
        <div role="dialog" aria-modal="true" aria-labelledby="cancel-title" className={styles.dialog}>
          <p id="cancel-title">{CANCEL_CONFIRM}</p>
          <p className="hint">{videoTitle(confirm)}</p>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className="btn"
              disabled={cancel.isPending}
              onClick={() => confirm.id && cancel.mutate(confirm.id)}
            >
              Hủy bài
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              Không
            </button>
          </div>
        </div>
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
