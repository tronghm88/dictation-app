// The result of a submitted try (FR-020, FR-028): both scores, every question with its evidence,
// the transcript and free listening.
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { problemCode } from '../../api';
import type {
  QuizReport,
  QuizResultQuestion,
  QuizResultSummary,
  QuizSentenceTime,
  QuizTryResult,
} from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import type { PlayerController } from '../../player/player-controller';
import { SpeedSelect } from './ListenControls';
import { clock, PART_PAD_S, QUIZ_TEXT, REPORT_REASONS } from './quizText';
import styles from './quiz.module.css';

interface PlayerState {
  controller: PlayerController | null;
  ready: boolean;
  playing: boolean;
  speeds: number[];
}

interface ListeningProps {
  player: PlayerState;
  durationS: number;
}

/** Any part of the lesson, with seek and speed: the limits end with the submit. */
function useFreeListening({ player, durationS }: ListeningProps) {
  const [position, setPosition] = useState(0);
  const [rate, setRateState] = useState(1);
  const { controller } = player;

  const playFrom = (from: number, toS?: number) => {
    if (!controller) return;
    setPosition(from);
    controller.playFull(from, rate, { toS, onProgress: setPosition });
  };

  return {
    position,
    rate,
    playFrom,
    playSentence: (s: QuizSentenceTime) => playFrom(Math.max(0, s.start - PART_PAD_S), s.end + PART_PAD_S),
    toggle: () => {
      if (player.playing) controller?.pause();
      // At the end, "play" starts again from the beginning.
      else playFrom(position >= durationS - 0.5 ? 0 : position);
    },
    seek: (to: number) => {
      if (player.playing) playFrom(to);
      else setPosition(to);
    },
    setRate: (next: number) => {
      setRateState(next);
      controller?.setRate(next);
    },
  };
}

function Mark({ right }: { right: boolean }) {
  return (
    <span className={right ? styles.right : styles.wrong}>
      <span aria-hidden="true">{right ? '✓' : '✗'} </span>
      {right ? QUIZ_TEXT.right : QUIZ_TEXT.wrong}
    </span>
  );
}

function Answer({ label, value, question, testId }: {
  label: string;
  value: number | null;
  question: QuizResultQuestion;
  testId: string;
}) {
  return (
    <p className={styles.answerLine} data-testid={testId}>
      <span className="hint">{label}:</span>{' '}
      <span>{value === null ? QUIZ_TEXT.blank : question.options[value]}</span>{' '}
      <Mark right={value === question.correct} />
    </p>
  );
}

const scoreText = (value: number | null) => (value === null ? '—' : String(value));

interface TriesProps {
  /** The first submitted try. */
  first: QuizResultSummary;
  latest: QuizResultSummary;
}

/** The first try and, after a retake, the latest one (FR-029, US4). */
function tries({ first, latest }: TriesProps) {
  const rows: { label: string; summary: QuizResultSummary }[] = [{ label: QUIZ_TEXT.firstTry, summary: first }];
  if (latest.tryId !== first.tryId) rows.push({ label: QUIZ_TEXT.retake, summary: latest });
  return rows;
}

const summaryText = (s: QuizResultSummary) =>
  QUIZ_TEXT.summary(scoreText(s.firstScore), scoreText(s.finalScore));

/** Buttons that open the result of each try. Only shown while no try is being done. */
export function TrySummaries({ shownId, onOpen, ...props }: TriesProps & {
  shownId: string | null;
  onOpen(tryId: string): void;
}) {
  return (
    <div className={styles.tries} role="group" aria-label={QUIZ_TEXT.tries}>
      {tries(props).map(({ label, summary }) => (
        <button
          key={summary.tryId}
          type="button"
          className={styles.summary}
          aria-pressed={shownId === summary.tryId}
          onClick={() => onOpen(summary.tryId)}
        >
          <strong>{label}:</strong> {summaryText(summary)}
        </button>
      ))}
    </div>
  );
}

/**
 * Scores of earlier tries while a new one is being done: numbers only, because their answers and
 * transcript must not be seen before the new submit (FR-021).
 */
export function PastScores(props: TriesProps) {
  return (
    <ul className={styles.pastScores} aria-label={QUIZ_TEXT.tries} data-testid="quiz-past-scores">
      {tries(props).map(({ label, summary }) => (
        <li key={summary.tryId}>
          {label}: {summaryText(summary)}
        </li>
      ))}
    </ul>
  );
}

/** "Báo câu hỏi lỗi" on a question of a library lesson (FR-039). */
function ReportQuestion({ questionId, onReported }: { questionId: string; onReported(id: string): void }) {
  const api = useApi();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<QuizReport['reason']>('wrong_answer');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function send(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    api
      .reportQuizQuestion(questionId, { reason, note: note.trim() || undefined })
      .then(
        () => onReported(questionId),
        (err: unknown) => {
          setError(problemCode(err) === 'not_reportable' ? QUIZ_TEXT.notReportable : QUIZ_TEXT.reportFailed);
        },
      )
      .finally(() => setSending(false));
  }

  if (!open) {
    return (
      <button type="button" className={styles.play} onClick={() => setOpen(true)}>
        {QUIZ_TEXT.report}
      </button>
    );
  }
  return (
    <form className={styles.report} aria-label={QUIZ_TEXT.report} onSubmit={send}>
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      <fieldset>
        <legend>{QUIZ_TEXT.reportReason}</legend>
        {REPORT_REASONS.map((r) => (
          <label key={r.value}>
            <input
              type="radio"
              name={`${id}-reason`}
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
            />{' '}
            {r.label}
          </label>
        ))}
      </fieldset>
      <label className="field-label" htmlFor={`${id}-note`}>
        {QUIZ_TEXT.reportNote}
      </label>
      <textarea id={`${id}-note`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      <div className={styles.row}>
        <button type="submit" className="btn" disabled={sending}>
          {QUIZ_TEXT.reportSend}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
          {QUIZ_TEXT.cancel}
        </button>
      </div>
    </form>
  );
}

interface ResultViewProps extends ListeningProps {
  result: QuizTryResult;
  /** Questions reported on this page; the result read before does not know them. */
  reported: ReadonlySet<string>;
  onReported(questionId: string): void;
}

export function ResultView({ result, player, durationS, reported, onReported }: ResultViewProps) {
  const listening = useFreeListening({ player, durationS });

  const sentenceButton = (s: QuizSentenceTime) => (
    <button
      type="button"
      className={styles.play}
      disabled={!player.ready}
      aria-label={`${QUIZ_TEXT.playEvidence} (${clock(s.start)})`}
      onClick={() => listening.playSentence(s)}
    >
      <span aria-hidden="true">▶ </span>
      {QUIZ_TEXT.playEvidence}
    </button>
  );
  return (
    <div className={styles.result}>
      <div className={styles.scores}>
        <p className={styles.scoreCard}>
          <span className="hint">{QUIZ_TEXT.firstScore}</span>
          <strong className={styles.score}>{scoreText(result.firstScore)}</strong>
        </p>
        <p className={styles.scoreCard}>
          <span className="hint">{QUIZ_TEXT.finalScore}</span>
          <strong className={styles.score}>{scoreText(result.finalScore)}</strong>
        </p>
      </div>
      <p className="hint">
        {QUIZ_TEXT.listensUsed(result.listensUsed)} · {QUIZ_TEXT.shortUsed(result.shortPlaysUsed)}
      </p>

      <div className={styles.controls}>
        <div className={styles.row}>
          <button type="button" className="btn" disabled={!player.ready} onClick={listening.toggle}>
            {player.playing ? QUIZ_TEXT.pause : QUIZ_TEXT.play}
          </button>
          <SpeedSelect speeds={player.speeds} value={listening.rate} onChange={listening.setRate} />
        </div>
        <div className={styles.seekRow}>
          <input
            type="range"
            className={styles.seek}
            aria-label={QUIZ_TEXT.position}
            aria-valuetext={clock(listening.position)}
            min={0}
            max={Math.max(1, Math.ceil(durationS))}
            step={1}
            value={Math.floor(listening.position)}
            disabled={!player.ready}
            onChange={(e) => listening.seek(Number(e.target.value))}
          />
          <span>
            {clock(listening.position)} / {clock(durationS)}
          </span>
        </div>
      </div>

      <ol className={styles.questions} aria-label={QUIZ_TEXT.questions}>
        {result.questions.map((q, i) => (
          <li key={q.id} className={styles.question} data-testid="quiz-result-question">
            <h2 className={styles.legend}>
              {i + 1}. {q.text}
            </h2>
            {q.removed && <p className="hint">{QUIZ_TEXT.removed}</p>}
            <Answer label={QUIZ_TEXT.firstAnswer} value={q.firstAnswer} question={q} testId="first-answer" />
            <Answer label={QUIZ_TEXT.finalAnswer} value={q.finalAnswer} question={q} testId="final-answer" />
            <p className={styles.answerLine} data-testid="correct-answer">
              <strong>
                {QUIZ_TEXT.correctAnswer}: {q.options[q.correct]}
              </strong>
            </p>
            <p className="hint">{QUIZ_TEXT.evidence}</p>
            {q.evidence.map((s) => (
              <blockquote key={s.start} className={styles.evidence}>
                <p>{s.text}</p>
                {sentenceButton(s)}
              </blockquote>
            ))}
            {q.reported || reported.has(q.id) ? (
              <p role="status" className="hint">
                {QUIZ_TEXT.reported}
              </p>
            ) : (
              q.reportable && !q.removed && <ReportQuestion questionId={q.id} onReported={onReported} />
            )}
          </li>
        ))}
      </ol>

      <section aria-labelledby="quiz-transcript">
        <h2 id="quiz-transcript" className={styles.heading}>
          {QUIZ_TEXT.transcript}
        </h2>
        <ul className={styles.transcript}>
          {result.transcript.map((s) => (
            <li key={s.start}>
              <button
                type="button"
                className={styles.sentenceTime}
                disabled={!player.ready}
                title={QUIZ_TEXT.playEvidence}
                onClick={() => listening.playFrom(s.start)}
              >
                {clock(s.start)}
              </button>
              <span>{s.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
