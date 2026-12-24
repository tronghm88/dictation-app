// The quiz tab (spec 007 US1): the states of contracts/ui-text.md.
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { problemCode } from '../../api';
import type { Quiz, QuizResultSummary } from '../../api';
import { useActiveTime } from '../../app/activity/useActiveTime';
import { useApi } from '../../app/auth/AuthContext';
import { Modal } from '../../app/Modal';
import { DEFAULT_PLAYER_CONFIG } from '../../player/player-controller';
import { usePlayer } from '../../player/usePlayer';
import type { PlayerSource } from '../../player/usePlayer';
import { PlayerFrame } from '../lesson/PlayerFrame';
import { ListenControls } from './ListenControls';
import { QuestionList } from './QuestionList';
import { QUIZ_TEXT } from './quizText';
import { PastScores, ResultView, TrySummaries } from './ResultView';
import { useQuizTry } from './useQuizTry';
import styles from './quiz.module.css';

interface QuizPanelProps {
  quiz: Quiz;
  /** False while the other tab is shown. */
  active: boolean;
  /** When the quiz was read: a new read starts the try again from it. */
  version: number;
  /** Reads the quiz again (the try no longer matches the server). */
  onReload(): void;
}

export function QuizPanel({ quiz, version, active, onReload }: QuizPanelProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const reload = (text: string | null) => {
    setNotice(text);
    onReload();
  };
  /**
   * A new quiz was asked for on this page. A ready quiz stays ready while the new one is made, so
   * the read alone would show no change, and a second request would use another recreation.
   */
  const [recreating, setRecreating] = useState(false);
  const canRecreate = quiz.canRecreate && !recreating;
  const onRecreated = () => {
    setRecreating(true);
    reload(null);
  };
  /** Earlier results stay readable while there is no new quiz to do. */
  const past = quiz.results.latest !== null && !quiz.openTry;

  return (
    <>
      {notice && (
        <p role="status" className="alert-info">
          {notice}
        </p>
      )}
      {recreating && quiz.state !== 'preparing' && (
        <p role="status" className="alert-info">
          {QUIZ_TEXT.preparing}
        </p>
      )}
      {quiz.state === 'preparing' && <p className="hint">{QUIZ_TEXT.preparing}</p>}
      {quiz.state === 'unavailable' && <p className="hint">{QUIZ_TEXT.unavailable}</p>}
      {quiz.state === 'unavailable' && canRecreate && (
        <RecreateQuiz
          videoId={quiz.lesson.videoId}
          onRecreated={onRecreated}
          onUnavailable={() => reload(null)}
        />
      )}
      {(quiz.state === 'ready' || past) && (
        <QuizTaking
          key={version}
          quiz={quiz}
          active={active}
          onReload={reload}
          canRecreate={canRecreate}
          onRecreated={onRecreated}
        />
      )}
    </>
  );
}

interface RecreateQuizProps {
  videoId: string;
  /** The api queued a new quiz. */
  onRecreated(): void;
  /** Quizzes were switched off meanwhile: nothing is made. */
  onUnavailable(): void;
}

/** "Tạo quiz mới" for an own lesson (FR-037). */
function RecreateQuiz({ videoId, onRecreated, onUnavailable }: RecreateQuizProps) {
  const api = useApi();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function recreate() {
    setSending(true);
    setError(null);
    api
      .recreateQuiz(videoId)
      .then(onRecreated, (err: unknown) => {
        const code = problemCode(err);
        if (code === 'quiz_unavailable') return onUnavailable();
        setError(
          code === 'recreate_limit'
            ? QUIZ_TEXT.recreateLimit
            : code === 'quiz_job_open'
              ? QUIZ_TEXT.preparing
              : QUIZ_TEXT.recreateFailed,
        );
      })
      .finally(() => setSending(false));
  }

  return (
    <div className={styles.recreate}>
      <button type="button" className="btn btn-secondary" disabled={sending} onClick={recreate}>
        {QUIZ_TEXT.recreate}
      </button>
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
    </div>
  );
}

interface QuizTakingProps {
  quiz: Quiz;
  active: boolean;
  /** Reads the quiz again and shows `notice`, if any. */
  onReload(notice: string | null): void;
  canRecreate: boolean;
  onRecreated(): void;
}

function QuizTaking({ quiz, active, onReload, canRecreate, onRecreated }: QuizTakingProps) {
  const api = useApi();
  const { videoId, source, youtubeId, durationS, title } = quiz.lesson;
  const playerSource = useMemo<PlayerSource | null>(() => {
    if (source === 'audio') return { kind: 'audio', videoId };
    return youtubeId ? { kind: 'youtube', youtubeId } : null;
  }, [source, videoId, youtubeId]);
  const { attachHost, ...player } = usePlayer(playerSource, DEFAULT_PLAYER_CONFIG);
  const { controller, playing } = player;
  const ready = player.status === 'ready';
  useActiveTime('quiz', { enabled: active, playing, tickWhilePlaying: true });

  const quizTry = useQuizTry({ api, quiz, controller, playing, active, onReload });

  // Without an open try, the latest result is what the learner sees.
  const submittedNow = quizTry.result;
  const latest: QuizResultSummary | null = submittedNow ?? (quiz.openTry ? null : quiz.results.latest);
  const first = quiz.results.first ?? latest;
  const submitted = latest !== null;
  /** The try whose result is open; the latest one until the learner picks another. */
  const [viewId, setViewId] = useState<string | null>(null);
  const shownId = latest ? (viewId ?? latest.tryId) : null;
  const fetched = shownId !== null && shownId !== submittedNow?.tryId;
  const stored = useQuery({
    queryKey: ['quiz-result', shownId],
    queryFn: () => api.getQuizResult(shownId ?? ''),
    enabled: fetched,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  const result = shownId === null ? null : fetched ? (stored.data ?? null) : submittedNow;
  const [reported, setReported] = useState<ReadonlySet<string>>(() => new Set());

  const [retaking, setRetaking] = useState(false);
  const [retakeFailed, setRetakeFailed] = useState(false);
  /** A new try with new limits (US4); the quiz read then carries it. */
  function retake() {
    controller?.stop();
    setRetaking(true);
    setRetakeFailed(false);
    api
      .startQuizTry(videoId)
      .then(
        () => onReload(null),
        (err: unknown) => {
          if (problemCode(err) === 'quiz_unavailable') onReload(null);
          else setRetakeFailed(true);
        },
      )
      .finally(() => setRetaking(false));
  }
  const past = quiz.results;

  // Before submit a click on the video must not use a listen; after it, listening is free.
  useEffect(() => {
    controller?.setGuard(!submitted);
  }, [controller, submitted]);

  /** Number of blank questions waiting for the confirmation. */
  const [confirm, setConfirm] = useState<number | null>(null);
  const blanks = quiz.questions.filter((q) => quizTry.answers[q.id] === undefined).length;
  const submit = (confirmBlank: boolean) => {
    setConfirm(null);
    void quizTry.submit(confirmBlank).then((asked) => {
      if (asked) setConfirm(asked.blankIds.length || Math.max(1, blanks));
    });
  };
  const canSubmit = quizTry.phase === 'between' || quizTry.phase === 'final';

  return (
    <div className={styles.quiz}>
      <div className={styles.media}>
        <PlayerFrame
          attachHost={attachHost}
          status={player.status}
          isAudio={source === 'audio'}
          title={title ?? 'Bài học'}
          captionCover={null}
          messagesBelow
        />
        {!submitted && (
          <ListenControls
            quizTry={quizTry}
            limits={quiz.limits}
            durationS={durationS}
            ready={ready}
            playing={playing}
            speeds={player.speeds}
          />
        )}
        {!submitted && quizTry.message && (
          <p role="alert" className="alert-error">
            {quizTry.message}
          </p>
        )}
      </div>

      <div className={styles.content}>
        {latest && first ? (
          <div className={styles.result}>
            <TrySummaries
              first={first}
              latest={latest}
              shownId={shownId}
              onOpen={(tryId) => {
                controller?.stop();
                setViewId(tryId);
              }}
            />
            {quiz.state === 'ready' && (
              <div className={styles.row}>
                <button type="button" className="btn" disabled={retaking} onClick={retake}>
                  {QUIZ_TEXT.retake}
                </button>
                {canRecreate && (
                  <RecreateQuiz videoId={videoId} onRecreated={onRecreated} onUnavailable={() => onReload(null)} />
                )}
              </div>
            )}
            {retakeFailed && (
              <p role="alert" className="alert-error">
                {QUIZ_TEXT.retakeFailed}
              </p>
            )}
            {result ? (
              <ResultView
                key={result.tryId}
                result={result}
                durationS={durationS}
                player={{ controller, ready, playing, speeds: player.speeds }}
                reported={reported}
                onReported={(id) => setReported((known) => new Set([...known, id]))}
              />
            ) : stored.isError ? (
              <p role="alert" className="alert-error">
                {QUIZ_TEXT.resultFailed}{' '}
                <button type="button" className="btn btn-secondary" onClick={() => void stored.refetch()}>
                  {QUIZ_TEXT.retry}
                </button>
              </p>
            ) : (
              <p role="status" className="page-status">
                {QUIZ_TEXT.loadingResult}
              </p>
            )}
          </div>
        ) : (
          <>
            {(quizTry.tryState?.number ?? 1) > 1 && <p className={styles.retakeLabel}>{QUIZ_TEXT.retake}</p>}
            {past.first && past.latest && <PastScores first={past.first} latest={past.latest} />}
            {quizTry.saveFailed && (
              <p role="alert" className="alert-error">
                {QUIZ_TEXT.saveFailed}{' '}
                <button type="button" className="btn btn-secondary" onClick={quizTry.retrySave}>
                  {QUIZ_TEXT.saveAgain}
                </button>
              </p>
            )}
            <QuestionList
              questions={quiz.questions}
              answers={quizTry.answers}
              onChoose={quizTry.choose}
              disabled={quizTry.submitting}
            />
            {canSubmit && (
              <button
                type="button"
                className={`btn ${styles.submit}`}
                disabled={quizTry.submitting}
                onClick={() => (blanks > 0 ? setConfirm(blanks) : submit(false))}
              >
                {QUIZ_TEXT.submit}
              </button>
            )}
          </>
        )}
      </div>

      {confirm !== null && (
        <Modal title={QUIZ_TEXT.submit} onClose={() => setConfirm(null)}>
          <p>{QUIZ_TEXT.confirmBlanks(confirm)}</p>
          <div className={styles.row}>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              {QUIZ_TEXT.cancel}
            </button>
            <button type="button" className="btn" onClick={() => submit(true)}>
              {QUIZ_TEXT.submit}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
