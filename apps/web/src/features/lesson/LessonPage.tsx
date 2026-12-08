import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { isApiError } from '../../api';
import type { Lesson } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { usePlayer } from '../../player/usePlayer';
import { DesktopOnly, useIsDictationCapable } from './DesktopOnly';
import { isDone, toLessonData } from './lessonModel';
import type { LessonData, Segment, SegmentStatus } from './lessonModel';
import { Outline } from './Outline';
import { Practice } from './Practice';
import { ShortcutHelp } from './ShortcutHelp';
import { useLessonProgress, useLessonSession } from './useAttempt';
import styles from './lesson.module.css';

export const lessonQueryKey = (videoId: string) => ['lesson', videoId] as const;

function LessonError({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const status = isApiError(error) ? error.status : 0;
  const text =
    status === 409
      ? 'Video này chưa sẵn sàng để luyện.'
      : status === 404
        ? 'Không tìm thấy bài học này.'
        : 'Không tải được bài học.';
  return (
    <section>
      <p role="alert" className="alert-error">
        {text}
      </p>
      <p>
        <Link to="/videos">Về danh sách video</Link>
        {status !== 404 && status !== 409 && (
          <>
            {' · '}
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              Thử lại
            </button>
          </>
        )}
      </p>
    </section>
  );
}

/** The lesson page (US2, T075). Dictation is desktop-only (FR-082). */
export function LessonPage() {
  const capable = useIsDictationCapable();
  return capable ? <LessonLoader /> : <DesktopOnly />;
}

function LessonLoader() {
  const { videoId = '' } = useParams();
  const api = useApi();
  const lesson = useQuery({
    queryKey: lessonQueryKey(videoId),
    queryFn: () => api.get('/videos/{id}/lesson', { params: { id: videoId } }),
    // Lesson state changes only by this page; do not refetch in the middle of practice.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  const data = useMemo(
    () => (lesson.data ? toLessonData(lesson.data, videoId) : null),
    [lesson.data, videoId],
  );

  if (lesson.isPending) {
    return (
      <p role="status" className="page-status">
        Đang tải bài học…
      </p>
    );
  }
  if (lesson.isError) return <LessonError error={lesson.error} onRetry={() => void lesson.refetch()} />;
  if (!data || data.segments.length === 0) {
    return (
      <section>
        <h1>{data?.title ?? 'Bài học'}</h1>
        <p className="hint">Bài học này chưa có câu nào.</p>
        <Link to="/videos">Về danh sách video</Link>
      </section>
    );
  }
  return <LessonView key={videoId} data={data} />;
}

function LessonView({ data }: { data: LessonData }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { videoId, segments } = data;
  const [currentIdx, setCurrentIdx] = useState(data.currentSegmentIdx);
  const [statuses, setStatuses] = useState<Record<string, SegmentStatus>>(data.statuses);
  /** Bumped to start a sentence fresh (redo from the outline, restart lesson). */
  const [epochs, setEpochs] = useState<Record<string, number>>({});
  /** The open attempt of the lesson response is used only for the first sentence shown. */
  const [openAttemptUsed, setOpenAttemptUsed] = useState(false);
  const [rate, setRate] = useState(1);
  const [videoHidden, setVideoHidden] = useState(false);
  const [lessonDone, setLessonDone] = useState(false);

  const { attachHost, ...player } = usePlayer(data.youtubeId, data.player);
  const session = useLessonSession(api, videoId);
  const { saveCurrent, progressError } = useLessonProgress(api, videoId);

  const segment = segments[currentIdx] ?? segments[0];
  const status: SegmentStatus = segment ? (statuses[segment.id] ?? 'none') : 'none';

  const go = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= segments.length || idx === currentIdx) return;
      player.controller?.stop();
      setOpenAttemptUsed(true);
      setCurrentIdx(idx);
      saveCurrent(idx);
    },
    [segments.length, currentIdx, player.controller, saveCurrent],
  );

  const onStatusChange = useCallback((segmentId: string, next: SegmentStatus) => {
    setStatuses((s) => ({ ...s, [segmentId]: next }));
  }, []);

  const onSegmentUpdated = useCallback(
    (updated: Segment) => {
      queryClient.setQueryData<Lesson>(lessonQueryKey(videoId), (old) =>
        old
          ? {
              ...old,
              segments: (old.segments ?? []).map((s) =>
                s.id === updated.id ? { ...s, editedText: updated.editedText } : s,
              ),
            }
          : old,
      );
    },
    [queryClient, videoId],
  );

  /** A finished sentence starts fresh: the next play or check creates a new attempt. */
  const freshStart = (ids: string[]) => {
    setStatuses((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, 'none' as const])) }));
    setEpochs((e) => ({ ...e, ...Object.fromEntries(ids.map((id) => [id, (e[id] ?? 0) + 1])) }));
    setOpenAttemptUsed(true);
  };

  const redoAt = (idx: number) => {
    const s = segments[idx];
    if (!s) return;
    freshStart([s.id]);
    if (idx !== currentIdx) go(idx);
  };

  const restart = () => {
    freshStart(segments.map((s) => s.id));
    setLessonDone(false);
    player.controller?.stop();
    setCurrentIdx(0);
    saveCurrent(0);
  };

  if (!segment) return null;
  const initialAttempt =
    !openAttemptUsed && data.openAttempt?.segmentId === segment.id ? data.openAttempt : null;

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>{data.title}</h1>
        <Link to="/videos" className={styles.back}>
          ← Danh sách video
        </Link>
      </header>
      {progressError && (
        <p role="alert" className="alert-error">
          {progressError}
        </p>
      )}
      {lessonDone && (
        <p role="status" className="alert-success">
          🎉 Bạn đã hoàn thành bài học này!
        </p>
      )}
      <div className={styles.layout}>
        <Outline
          segments={segments}
          statuses={statuses}
          currentIdx={currentIdx}
          onSelect={go}
          onRedo={redoAt}
          onRestart={restart}
        />
        <div className={styles.practice}>
          <div className={styles.playerWrap}>
            <div className={styles.playerHost} ref={attachHost} />
            {!isDone(status) && (
              <div className={styles.captionCover} data-testid="caption-cover" aria-hidden="true">
                Phụ đề được che khi đang làm câu
              </div>
            )}
            {videoHidden && <div className={styles.videoHidden}>Video đang ẩn</div>}
            {player.status === 'loading' && (
              <p className={styles.playerMessage} role="status">
                Đang tải video…
              </p>
            )}
            {player.status === 'error' && (
              <p className={styles.playerMessage} role="alert">
                Không phát được video này. Video có thể đã bị xoá, để riêng tư hoặc không cho phép nhúng.
              </p>
            )}
          </div>
          <Practice
            key={`${segment.id}:${epochs[segment.id] ?? 0}`}
            api={api}
            segment={segment}
            index={currentIdx}
            total={segments.length}
            initialStatus={status}
            initialAttempt={initialAttempt}
            ensureSession={session.ensureSession}
            resetSession={session.resetSession}
            grading={data.grading}
            minRangeS={data.player.minRangeS}
            player={{
              controller: player.controller,
              ready: player.status === 'ready',
              playing: player.playing,
              speeds: player.speeds,
            }}
            rate={player.speeds.includes(rate) ? rate : 1}
            onRateChange={setRate}
            videoHidden={videoHidden}
            onToggleVideo={() => setVideoHidden((v) => !v)}
            onStatusChange={onStatusChange}
            onLessonCompleted={() => setLessonDone(true)}
            onGo={go}
            onSegmentUpdated={onSegmentUpdated}
          />
        </div>
        <ShortcutHelp />
      </div>
    </section>
  );
}
