import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useSearchParams } from 'react-router';
import { problemCode } from '../../api';
import type { JobStage, MyCategory, MyLimits, Video } from '../../api';
import { Modal } from '../../app/Modal';
import { accountIdOf } from '../../app/auth/accountId';
import { useApi } from '../../app/auth/AuthContext';
import { LessonTile, videoTitle } from '../listening/LessonTile';
import listening from '../listening/listening.module.css';
import { AddLessonModal } from './AddVideoPage';
import { MyCategoriesModal } from './MyCategoriesModal';
import { lessonsOf, NO_CATEGORY, NO_CATEGORY_LABEL, shownCategory, useMyCategories } from './myCategories';
import { recordingStore } from '../shadowing/deviceStore';
import { removeRecordings } from '../shadowing/recordingRules';
import { canSeeLibrary, limitsQueryKey, videoListQueryKey, videosQueryKey } from './videosQuery';
import type { ListNotice } from './videosQuery';
import styles from './videos.module.css';

/**
 * How often the list is reloaded while a lesson is queued or processing (spec 004 FR-028: the
 * stage and queue position update without a reload). It stops when nothing is pending.
 */
export const VIDEO_LIST_POLL_MS = 10_000;

type VideoStatus = NonNullable<Video['status']>;

const PENDING_STATUSES: ReadonlySet<VideoStatus> = new Set<VideoStatus>(['queued', 'processing']);

const STATUS_LABELS: Record<Exclude<VideoStatus, 'ready'>, string> = {
  queued: 'Đang chờ',
  processing: 'Đang xử lý',
  failed: 'Lỗi',
};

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
  writing_quiz: 'tạo quiz',
};

const CANCEL_CONFIRM = 'Hủy bài này? Bạn có thể thêm bài khác trong hôm nay.';
const CANCEL_STARTED = 'Bài đã bắt đầu xử lý, không thể hủy nữa.';
const DELETE_CONFIRM = 'Xóa bài này? Bài học và tiến độ luyện tập của bài sẽ bị xóa, không khôi phục được.';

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

type Confirm = { kind: 'cancel' | 'delete'; video: Video };

/** Label before the error: a failed lesson, or an earlier try while the next one waits or runs. */
function failureLabel(status: Video['status']): string {
  if (status === 'failed') return 'Lý do lỗi: ';
  if (status === 'processing') return 'Lần thử trước bị lỗi, đang thử lại. Lỗi: ';
  return 'Lần thử trước bị lỗi, sẽ thử lại. Lỗi: ';
}

interface OwnTileProps {
  video: Video;
  limits: MyLimits | undefined;
  categories: MyCategory[];
  /** Page the lesson's back link returns to. */
  from: string | undefined;
  onConfirm(confirm: Confirm): void;
  onMove(videoId: string, categoryId: string | null): void;
}

/** Ready: thumbnail and name. Otherwise also the status, the stage and the error (spec 004 FR-028). */
function OwnTile({ video, limits, categories, from, onConfirm, onMove }: OwnTileProps) {
  const title = videoTitle(video);
  const status = video.status;
  const progress = progressText(video);
  const failure = status === 'failed' ? failureText(video, limits) : video.lastError;
  const kind: Confirm['kind'] | null = video.cancellable ? 'cancel' : isDeletable(video) ? 'delete' : null;

  return (
    <LessonTile video={video} from={from}>
      {/* A lesson moved from this learner, who cannot see the library (spec 004 FR-009a). */}
      {video.origin === 'library' && (
        <span className={`${styles.badge} ${styles.origin} ${styles.corner}`}>Thư viện</span>
      )}
      {status && status !== 'ready' && (
        <div className={styles.state}>
          <span className={`${styles.badge} ${styles[status]}`}>{STATUS_LABELS[status]}</span>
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
      )}
      {/* Only own lessons take an own category (fast 20261226-062710). */}
      {categories.length > 0 && video.origin !== 'library' && video.id && (
        <select
          className={`input ${styles.categoryChoice}`}
          aria-label={`Chủ đề của bài: ${title}`}
          value={video.myCategoryId ?? ''}
          onChange={(e) => onMove(video.id!, e.target.value || null)}
        >
          <option value="">{NO_CATEGORY_LABEL}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      {kind && video.id && (
        <button
          type="button"
          className={`${styles.remove} ${styles.corner}`}
          aria-label={`${kind === 'cancel' ? 'Hủy bài' : 'Xóa bài'}: ${title}`}
          title={kind === 'cancel' ? 'Hủy bài' : 'Xóa bài'}
          onClick={() => onConfirm({ kind, video })}
        >
          ✕
        </button>
      )}
    </LessonTile>
  );
}

/** "File của tôi": the learner's own lessons as tiles, and "Thêm bài học" (US1, FR-010..FR-012). */
export function VideoListPage() {
  const api = useApi();
  const location = useLocation();
  const listNotice = (location.state as Partial<ListNotice> | null)?.notice ?? null;
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [params, setParams] = useSearchParams();
  const categories = useMyCategories().data ?? [];
  const shown = shownCategory(params.get('category'), categories);

  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  // Without library access no `origin` is sent: the answer is then the own lessons and the ones
  // moved from this learner to the library, which have no other place in the app (FR-009a).
  const origin = canSeeLibrary(limits.data) ? 'mine' : 'all';
  const videos = useQuery({
    queryKey: videoListQueryKey(origin),
    queryFn: () => api.get('/videos', { query: { origin: origin === 'mine' ? 'mine' : undefined } }),
    enabled: !limits.isPending,
    refetchInterval: (query) => videoListPollInterval(query.state.data),
  });

  const move = useMutation({
    mutationFn: ({ id, categoryId }: { id: string; categoryId: string | null }) =>
      api.put('/videos/{id}/category', { params: { id }, body: { categoryId } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: videosQueryKey }),
  });

  const remove = useMutation({
    mutationFn: ({ kind, id }: { kind: Confirm['kind']; id: string }) =>
      kind === 'cancel' ? api.cancelVideo(id) : api.deleteVideo(id),
    onSuccess: (_, { kind, id }) => {
      setRemoveError(null);
      // A deleted lesson takes its shadowing recording with it (spec 008). Not a reason to fail:
      // a recording left behind can no longer be opened.
      const account = accountIdOf(api.getAccessToken());
      if (kind === 'delete' && account) void removeRecordings(recordingStore, account, id).catch(() => undefined);
    },
    onError: (err, { kind }) =>
      setRemoveError(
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

  const lessons = lessonsOf(videos.data ?? [], shown);
  const entries = [
    { id: null, name: 'Tất cả' },
    ...categories,
    { id: NO_CATEGORY, name: NO_CATEGORY_LABEL },
  ];

  return (
    <section aria-label="File của tôi">
      <div className={styles.toolbar}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setAdded(null);
            setAdding(true);
          }}
        >
          Thêm bài học
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => setManaging(true)}>
          Quản lý chủ đề
        </button>
      </div>
      {categories.length > 0 && videos.isSuccess && (
        <div role="group" aria-label="Lọc theo chủ đề" className={styles.categoryFilter}>
          {entries.map(({ id, name }) => (
            <button
              key={id ?? 'all'}
              type="button"
              aria-pressed={shown === id}
              className={shown === id ? `${styles.tagChip} ${styles.tagChipOn}` : styles.tagChip}
              onClick={() => setParams(id ? { category: id } : {}, { replace: true })}
            >
              {name} ({lessonsOf(videos.data, id).length})
            </button>
          ))}
        </div>
      )}
      {added && (
        <p role="status" className="alert-success">
          {added}
        </p>
      )}
      {listNotice && (
        <p role="status" className="alert-error">
          {listNotice}
        </p>
      )}
      {removeError && (
        <p role="alert" className="alert-error">
          {removeError}
        </p>
      )}
      {move.isError && (
        <p role="alert" className="alert-error">
          Không đổi được chủ đề. Hãy thử lại.
        </p>
      )}
      {videos.isPending && <p role="status">Đang tải…</p>}
      {videos.isError && (
        <p role="alert" className="alert-error">
          Không tải được danh sách video.
        </p>
      )}
      {videos.isSuccess && videos.data.length === 0 && (
        <p className="hint">Bạn chưa có bài nào. Hãy bấm "Thêm bài học".</p>
      )}
      {videos.isSuccess && videos.data.length > 0 && lessons.length === 0 && (
        <p className="hint">Chủ đề này chưa có bài nào.</p>
      )}
      {lessons.length > 0 && (
        <ul className={listening.grid} aria-label="Bài học">
          {lessons.map((video, i) => (
            <OwnTile
              key={video.id ?? i}
              // While a move is being saved, the choice already shows the new category.
              video={
                move.isPending && move.variables.id === video.id
                  ? { ...video, myCategoryId: move.variables.categoryId }
                  : video
              }
              limits={limits.data}
              categories={categories}
              from={shown ? `/videos?category=${shown}` : undefined}
              onMove={(id, categoryId) => move.mutate({ id, categoryId })}
              onConfirm={(c) => {
                setRemoveError(null);
                setConfirm(c);
              }}
            />
          ))}
        </ul>
      )}
      {managing && <MyCategoriesModal categories={categories} onClose={() => setManaging(false)} />}
      {adding && (
        <AddLessonModal
          categories={categories}
          initialCategoryId={shown && shown !== NO_CATEGORY ? shown : ''}
          onClose={() => setAdding(false)}
          onAdded={(notice) => {
            setAdded(notice);
            setAdding(false);
          }}
        />
      )}
      {confirm && (
        <Modal
          title={confirm.kind === 'cancel' ? 'Hủy bài' : 'Xóa bài'}
          onClose={() => setConfirm(null)}
          locked={remove.isPending}
        >
          <p>{confirm.kind === 'cancel' ? CANCEL_CONFIRM : DELETE_CONFIRM}</p>
          <p className="hint">{videoTitle(confirm.video)}</p>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={confirm.kind === 'delete' ? 'btn btn-danger' : 'btn'}
              disabled={remove.isPending}
              onClick={() => confirm.video.id && remove.mutate({ kind: confirm.kind, id: confirm.video.id })}
            >
              {confirm.kind === 'cancel' ? 'Hủy bài' : 'Xóa bài'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              Không
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
