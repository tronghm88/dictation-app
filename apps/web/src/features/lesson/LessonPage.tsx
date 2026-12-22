import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { isApiError } from '../../api';
import type { Lesson, VocabItem } from '../../api';
import { useActiveTime } from '../../app/activity/useActiveTime';
import { useApi } from '../../app/auth/AuthContext';
import { EditLessonLink } from '../../app/EditLessonLink';
import { useLessonOpenReports } from '../../app/reportCount';
import { useRole } from '../../app/role';
import { usePlayer } from '../../player/usePlayer';
import type { PlayerSource } from '../../player/usePlayer';
import { DesktopOnly, useIsDictationCapable } from './DesktopOnly';
import { LevelEstimatePanel } from './LevelEstimatePanel';
import { expectedText, isDone, toLessonData } from './lessonModel';
import type { LessonData, Segment, SegmentStatus } from './lessonModel';
import { Outline } from './Outline';
import { Practice, SLOW_RATE } from './Practice';
import { ShortcutHelp } from './ShortcutHelp';
import { SuggestToLibrary } from './SuggestToLibrary';
import type { LessonFrom } from '../listening/LessonTile';
import { LESSON_REMOVED } from '../videos/videosQuery';
import type { ListNotice } from '../videos/videosQuery';
import { LESSON_UPDATED, useLessonProgress, useLessonSession } from './useAttempt';
import { VocabPanel } from './VocabPanel';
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
  /** Bumped after "restart lesson": the page starts again from the refetched lesson. */
  const [pass, setPass] = useState(0);
  const refetch = lesson.refetch;
  const restartLesson = useCallback(async () => {
    await api.post('/videos/{videoId}/restart', { params: { videoId } });
    await refetch();
    setPass((p) => p + 1);
  }, [api, videoId, refetch]);
  /**
   * `409 lesson_updated` (spec 005 FR-032): a moderator changed the sentences. Show the notice,
   * reload the lesson (the api moves the position to the matching sentence) and start the page
   * again from it; the typed text is not kept (spec 001).
   */
  const [updating, setUpdating] = useState(false);
  const updatingRef = useRef(false);
  const onLessonUpdated = useCallback(() => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setUpdating(true);
    void refetch().finally(() => {
      updatingRef.current = false;
      setUpdating(false);
      setPass((p) => p + 1);
    });
  }, [refetch]);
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
  return (
    <LessonView
      key={`${videoId}:${pass}`}
      data={data}
      onRestart={restartLesson}
      updating={updating}
      onLessonUpdated={onLessonUpdated}
    />
  );
}

const RESTART_ERROR = 'Không bắt đầu lại được bài học. Hãy thử lại.';

/** Shared placeholder image of audio lessons (spec 002 FR-021, FR-022). */
export const AUDIO_PLACEHOLDER_SRC = '/audio-placeholder.svg';

/** Player messages per lesson source (spec 002 T051). */
const PLAYER_TEXT = {
  youtube: {
    loading: 'Đang tải video…',
    error: 'Không phát được video này. Video có thể đã bị xoá, để riêng tư hoặc không cho phép nhúng.',
    hidden: 'Video đang ẩn',
  },
  audio: {
    loading: 'Đang tải audio…',
    error: 'Không phát được audio của bài học này. Hãy tải lại trang hoặc thử lại sau.',
    hidden: 'Ảnh bài học đang ẩn',
  },
} as const;

function playerSourceOf(data: LessonData): PlayerSource | null {
  if (data.source === 'audio') return { kind: 'audio', videoId: data.videoId };
  return data.youtubeId ? { kind: 'youtube', youtubeId: data.youtubeId } : null;
}

interface LessonViewProps {
  data: LessonData;
  onRestart(): Promise<void>;
  /** The lesson is reloading after `409 lesson_updated` (spec 005 FR-032). */
  updating?: boolean;
  onLessonUpdated?(): void;
}

function LessonView({ data, onRestart, updating = false, onLessonUpdated: onUpdatedRaw }: LessonViewProps) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { videoId, segments } = data;
  const [currentIdx, setCurrentIdx] = useState(data.currentSegmentIdx);
  const [statuses, setStatuses] = useState<Record<string, SegmentStatus>>(data.statuses);
  const [scores, setScores] = useState<Record<string, number | null>>(data.scores);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);
  /** Bumped to start a sentence fresh (redo from the outline). */
  const [epochs, setEpochs] = useState<Record<string, number>>({});
  /** The open attempt of the lesson response is used only for the first sentence shown. */
  const [openAttemptUsed, setOpenAttemptUsed] = useState(false);
  const [rate, setRate] = useState(1);
  const [rate2, setRate2] = useState(SLOW_RATE);
  const [videoHidden, setVideoHidden] = useState(false);
  const [lessonDone, setLessonDone] = useState(false);
  /** Sentence reached by a correct answer: it plays by itself (#20261210-104042). */
  const [autoPlayIdx, setAutoPlayIdx] = useState<number | null>(null);
  const [arrival, setArrival] = useState<{ idx: number; note: string } | null>(null);

  const playerSource = useMemo(() => playerSourceOf(data), [data]);
  const { attachHost, ...player } = usePlayer(playerSource, data.player);
  useActiveTime('dictation', { playing: player.playing });
  const isAudio = data.source === 'audio';
  // "Sửa bài học" for moderators on library lessons (spec 005 FR-009).
  const { isModerator } = useRole();
  // The lesson response has no report count: read it from GET /moderation/reports/count.
  const openReports = useLessonOpenReports(videoId, isModerator && !data.isOwn);
  const playerText = PLAYER_TEXT[data.source];
  const navigate = useNavigate();
  // Back to the library category the lesson was opened from, else to "File của tôi".
  const backTo = (useLocation().state as Partial<LessonFrom> | null)?.from ?? '/videos';
  // The lesson was removed while open (spec 004 US5 scenario 3): back to the list with a note.
  // Session, progress and attempt calls can all get the 404: leave only once.
  const removedRef = useRef(false);
  const onRemoved = useCallback(() => {
    if (removedRef.current) return;
    removedRef.current = true;
    player.controller?.stop();
    const state: ListNotice = { notice: LESSON_REMOVED };
    void navigate('/videos', { replace: true, state });
  }, [navigate, player.controller]);
  const session = useLessonSession(api, videoId);
  const { ensureSession: ensureSessionRaw } = session;
  const ensureSession = useCallback(
    () =>
      ensureSessionRaw().catch((err: unknown) => {
        if (isApiError(err) && err.status === 404) onRemoved();
        throw err;
      }),
    [ensureSessionRaw, onRemoved],
  );
  const onLessonUpdated = useCallback(() => {
    player.controller?.stop();
    onUpdatedRaw?.();
  }, [player.controller, onUpdatedRaw]);
  const { saveCurrent, progressError } = useLessonProgress(
    api,
    videoId,
    onRemoved,
    data.timelineVersion,
    onLessonUpdated,
  );

  const segment = segments[currentIdx] ?? segments[0];
  const status: SegmentStatus = segment ? (statuses[segment.id] ?? 'none') : 'none';

  const go = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= segments.length || idx === currentIdx) return;
      player.controller?.stop();
      setOpenAttemptUsed(true);
      setCurrentIdx(idx);
      setAutoPlayIdx(null);
      setArrival(null);
      saveCurrent(idx);
    },
    [segments.length, currentIdx, player.controller, saveCurrent],
  );

  const correctNext = useCallback(
    (idx: number, score: number | null) => {
      if (idx < 0 || idx >= segments.length) return;
      go(idx);
      setAutoPlayIdx(idx);
      setArrival({ idx, note: `Câu ${idx} chính xác${score !== null ? ` · ${score} điểm` : ''}` });
    },
    [go, segments.length],
  );

  const onStatusChange = useCallback((segmentId: string, next: SegmentStatus) => {
    setStatuses((s) => ({ ...s, [segmentId]: next }));
  }, []);

  const onScoreChange = useCallback((segmentId: string, score: number | null) => {
    setScores((s) => ({ ...s, [segmentId]: score }));
  }, []);

  const onSegmentUpdated = useCallback(
    (updated: Segment, vocab: VocabItem[]) => {
      queryClient.setQueryData<Lesson>(lessonQueryKey(videoId), (old) =>
        old
          ? {
              ...old,
              segments: (old.segments ?? []).map((s) =>
                s.id === updated.id ? { ...s, editedText: updated.editedText, vocab } : s,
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

  /**
   * Restart lesson (FR-032a): the api starts a new pass at sentence 1 and keeps every old
   * attempt; on success the page is rebuilt from the refetched lesson.
   */
  const restart = () => {
    if (restarting) return;
    player.controller?.stop();
    setRestarting(true);
    setRestartError(null);
    onRestart().catch(() => {
      setRestartError(RESTART_ERROR);
      setRestarting(false);
    });
  };

  if (!segment) return null;
  // Vocabulary (FR-052): of the current sentence once it is finished; otherwise, right after a
  // correct answer moved on by itself, of the sentence just finished (closed, so it stays small).
  const previous = arrival?.idx === currentIdx ? segments[currentIdx - 1] : undefined;
  const vocabOf = isDone(status)
    ? { segment, justFinished: false }
    : previous && isDone(statuses[previous.id] ?? 'none')
      ? { segment: previous, justFinished: true }
      : null;
  const initialAttempt =
    !openAttemptUsed && data.openAttempt?.segmentId === segment.id ? data.openAttempt : null;

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1>{data.title}</h1>
          {data.levelEstimate && <LevelEstimatePanel estimate={data.levelEstimate} />}
        </div>
        <Link to={backTo} className={styles.back}>
          ← Danh sách bài
        </Link>
        {data.isOwn && <SuggestToLibrary videoId={videoId} initial={data.suggestion} />}
        {isModerator && !data.isOwn && <EditLessonLink videoId={videoId} openReports={openReports} />}
      </header>
      {updating && (
        <p role="status" className="alert-info">
          {LESSON_UPDATED}
        </p>
      )}
      {progressError && (
        <p role="alert" className="alert-error">
          {progressError}
        </p>
      )}
      {restartError && (
        <p role="alert" className="alert-error">
          {restartError}
        </p>
      )}
      {lessonDone && (
        <p role="status" className="alert-success">
          🎉 Bạn đã hoàn thành bài học này!
        </p>
      )}
      <div className={styles.layout}>
        <div className={styles.practice}>
          <div className={styles.playerWrap}>
            <div className={styles.playerHost} ref={attachHost} />
            {isAudio && !videoHidden && (
              <div className={styles.audioPlaceholder} data-testid="audio-placeholder">
                <img src={AUDIO_PLACEHOLDER_SRC} alt="" className={styles.audioPlaceholderImage} />
                <p className={styles.audioPlaceholderTitle}>{data.title}</p>
              </div>
            )}
            {!isAudio && !isDone(status) && (
              <div className={styles.captionCover} data-testid="caption-cover" aria-hidden="true">
                Phụ đề được che khi đang làm câu
              </div>
            )}
            {videoHidden && <div className={styles.videoHidden}>{playerText.hidden}</div>}
            {player.status === 'loading' && (
              <p className={styles.playerMessage} role="status">
                {playerText.loading}
              </p>
            )}
            {player.status === 'error' && (
              <p className={styles.playerMessage} role="alert">
                {playerText.error}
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
            initialScore={scores[segment.id] ?? null}
            ensureSession={ensureSession}
            resetSession={session.resetSession}
            grading={data.grading}
            minRangeS={data.player.minRangeS}
            prevEnd={segments[currentIdx - 1]?.end}
            nextStart={segments[currentIdx + 1]?.start}
            player={{
              controller: player.controller,
              ready: player.status === 'ready',
              playing: player.playing,
              speeds: player.speeds,
            }}
            rate={player.speeds.includes(rate) ? rate : 1}
            onRateChange={setRate}
            rate2={player.speeds.includes(rate2) ? rate2 : Math.min(...player.speeds)}
            onRate2Change={setRate2}
            videoHidden={videoHidden}
            onToggleVideo={() => setVideoHidden((v) => !v)}
            onStatusChange={onStatusChange}
            onLessonCompleted={() => setLessonDone(true)}
            onScoreChange={onScoreChange}
            onRemoved={onRemoved}
            timelineVersion={data.timelineVersion}
            onLessonUpdated={onLessonUpdated}
            onGo={go}
            onCorrectNext={correctNext}
            autoPlay={autoPlayIdx === currentIdx}
            arrivalNote={arrival?.idx === currentIdx ? arrival.note : null}
            onSegmentUpdated={onSegmentUpdated}
            canCorrect={data.canCorrect}
          />
          {vocabOf && (
            <VocabPanel
              key={vocabOf.segment.id}
              api={api}
              segmentId={vocabOf.segment.id}
              sentence={expectedText(vocabOf.segment)}
              vocab={data.vocab[vocabOf.segment.id] ?? []}
              done
              showSentence={vocabOf.justFinished}
              collapsed={vocabOf.justFinished}
              title={vocabOf.justFinished ? `Từ vựng câu ${currentIdx} vừa xong` : 'Từ vựng'}
            />
          )}
        </div>
        <div className={styles.side} data-testid="lesson-side">
          <ShortcutHelp />
          <Outline
            segments={segments}
            statuses={statuses}
            scores={scores}
            currentIdx={currentIdx}
            onSelect={go}
            onRedo={redoAt}
            onRestart={restart}
            restarting={restarting}
          />
        </div>
      </div>
    </section>
  );
}
