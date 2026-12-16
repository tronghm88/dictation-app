import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { problemCode } from '../../api';
import type { JobStage, MyLimits, Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { AddVideoForm } from './AddVideoPage';
import { CATEGORY_NONE, LEVEL_NOT_SET, LibraryFilters, NO_LIBRARY_FILTER, isFilterEmpty } from './LibraryFilters';
import type { LibraryFilterValue } from './LibraryFilters';
import { SUGGESTION_LABELS, limitsQueryKey, videoListQueryKey, videosQueryKey } from './videosQuery';
import type { ListNotice, OriginFilter } from './videosQuery';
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
const DELETE_CONFIRM = 'Xóa bài này? Bài học và tiến độ luyện tập của bài sẽ bị xóa, không khôi phục được.';

/** Shared placeholder image of audio lessons (spec 002 FR-022, same file as the lesson page). */
const AUDIO_PLACEHOLDER_SRC = '/audio-placeholder.svg';

/** Own lessons can be deleted once they are ready or failed (spec 002 FR-027). */
const isDeletable = (v: Video) =>
  v.origin !== 'library' && (v.status === 'ready' || v.status === 'failed');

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
export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Title, else the YouTube id; audio lessons (no YouTube id) fall back to "Bài học" (spec 002). */
export const videoTitle = (v: Video) => v.title || v.youtubeId || (v.source === 'audio' ? 'Bài học' : 'Video');

/** Category, level and tags of a library lesson (spec 004 FR-036: "not set" values are named). */
function libraryMeta(v: Video): string {
  return [v.category?.name ?? CATEGORY_NONE, v.level ?? LEVEL_NOT_SET, ...(v.tags ?? [])].join(' · ');
}

type Confirm = { kind: 'cancel' | 'delete'; video: Video };

/** Label before the error: a failed lesson, or an earlier try while the next one waits or runs. */
function failureLabel(status: Video['status']): string {
  if (status === 'failed') return 'Lý do lỗi: ';
  if (status === 'processing') return 'Lần thử trước bị lỗi, đang thử lại. Lỗi: ';
  return 'Lần thử trước bị lỗi, sẽ thử lại. Lỗi: ';
}

interface VideoRowProps {
  video: Video;
  limits: MyLimits | undefined;
  onCancel(video: Video): void;
  onDelete(video: Video): void;
}

function VideoRow({ video, limits, onCancel, onDelete }: VideoRowProps) {
  const title = videoTitle(video);
  const isAudio = video.source === 'audio';
  const status = video.status;
  const duration = formatDuration(video.durationS);
  const added = formatDate(video.createdAt);
  const meta = [duration, added ? `Thêm lúc ${added}` : null].filter(Boolean).join(' · ');
  const progress = progressText(video);
  const failure = status === 'failed' ? failureText(video, limits) : video.lastError;

  return (
    <li className={styles.item}>
      {isAudio && (
        <img src={AUDIO_PLACEHOLDER_SRC} alt="" className={styles.thumb} data-testid="audio-thumb" />
      )}
      <div className={styles.info}>
        <span className={styles.title}>{title}</span>
        {meta && <span className="hint">{meta}</span>}
        {video.origin === 'library' && (
          <span className="hint" data-testid="library-meta">
            {libraryMeta(video)}
          </span>
        )}
        {progress && (
          <span className={styles.progress} data-testid="lesson-progress">
            {progress}
          </span>
        )}
        {failure && (
          <p className={styles.lastError}>
            {failureLabel(status)}
            {failure}
          </p>
        )}
      </div>
      <div className={styles.side}>
        {isAudio && <span className={`${styles.badge} ${styles.audio}`}>Audio</span>}
        {video.suggestion && (
          <span className={`${styles.badge} ${styles.suggestion}`} data-testid="suggestion-status">
            {SUGGESTION_LABELS[video.suggestion.status]}
          </span>
        )}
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
        {isDeletable(video) && video.id && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-label={`Xóa bài: ${title}`}
            onClick={() => onDelete(video)}
          >
            Xóa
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
  const location = useLocation();
  const listNotice = (location.state as Partial<ListNotice> | null)?.notice ?? null;
  const queryClient = useQueryClient();
  const filterId = useId();
  const [origin, setOrigin] = useState<OriginFilter>('all');
  const [filters, setFilters] = useState<LibraryFilterValue>(NO_LIBRARY_FILTER);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  // The library filters apply to library lessons only (FR-035); they are not used on "Mine".
  const activeFilters = origin === 'mine' ? NO_LIBRARY_FILTER : filters;
  // The api filters library lessons only and keeps every own lesson, so a set filter asks for
  // library lessons only; otherwise the filtered list would still show all own lessons.
  const queryOrigin: OriginFilter = isFilterEmpty(activeFilters) ? origin : 'library';
  const videos = useQuery({
    queryKey: videoListQueryKey(queryOrigin, activeFilters),
    queryFn: () =>
      api.get('/videos', {
        query: {
          origin: queryOrigin === 'all' ? undefined : queryOrigin,
          categoryId: activeFilters.categoryId ?? undefined,
          level: activeFilters.level ?? undefined,
          tag: activeFilters.tags.length > 0 ? activeFilters.tags : undefined,
        },
      }),
    refetchInterval: (query) => videoListPollInterval(query.state.data),
  });

  const cancel = useMutation({
    mutationFn: ({ kind, id }: { kind: Confirm['kind']; id: string }) =>
      kind === 'cancel' ? api.cancelVideo(id) : api.deleteVideo(id),
    onSuccess: () => setCancelError(null),
    onError: (err, { kind }) =>
      setCancelError(
        kind === 'delete'
          ? 'Không xóa được bài. Hãy thử lại.'
          : problemCode(err) === 'already_started'
            ? CANCEL_STARTED
            : 'Không hủy được bài. Hãy thử lại.',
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
      {libraryVisible && origin !== 'mine' && <LibraryFilters value={filters} onChange={setFilters} />}
      {listNotice && (
        <p role="status" className="alert-error">
          {listNotice}
        </p>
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
                setConfirm({ kind: 'cancel', video: v });
              }}
              onDelete={(v) => {
                setCancelError(null);
                setConfirm({ kind: 'delete', video: v });
              }}
            />
          ))}
        </ul>
      )}
      {confirm && (
        <div role="dialog" aria-modal="true" aria-labelledby="cancel-title" className={styles.dialog}>
          <p id="cancel-title">{confirm.kind === 'cancel' ? CANCEL_CONFIRM : DELETE_CONFIRM}</p>
          <p className="hint">{videoTitle(confirm.video)}</p>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={confirm.kind === 'delete' ? 'btn btn-danger' : 'btn'}
              disabled={cancel.isPending}
              onClick={() => confirm.video.id && cancel.mutate({ kind: confirm.kind, id: confirm.video.id })}
            >
              {confirm.kind === 'cancel' ? 'Hủy bài' : 'Xóa bài'}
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
