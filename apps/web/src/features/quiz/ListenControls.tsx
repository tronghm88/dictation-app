// The controls under the player before submit (FR-017 to FR-019): no seek bar.
import type { QuizLimits } from '../../api';
import { clock, QUIZ_TEXT } from './quizText';
import type { QuizTry } from './useQuizTry';
import styles from './quiz.module.css';

interface SpeedSelectProps {
  speeds: readonly number[];
  value: number;
  onChange(rate: number): void;
}

export function SpeedSelect({ speeds, value, onChange }: SpeedSelectProps) {
  return (
    <label className={styles.speed}>
      <span>{QUIZ_TEXT.speed}</span>
      <select value={String(value)} onChange={(e) => onChange(Number(e.target.value))}>
        {speeds.map((s) => (
          <option key={s} value={String(s)}>
            {s}x
          </option>
        ))}
      </select>
    </label>
  );
}

interface ListenControlsProps {
  quizTry: QuizTry;
  limits: QuizLimits;
  durationS: number;
  ready: boolean;
  playing: boolean;
  /** Speeds the player can do. */
  speeds: readonly number[];
}

export function ListenControls({ quizTry, limits, durationS, ready, playing, speeds }: ListenControlsProps) {
  const { phase, session, listenNumber, tryState } = quizTry;
  const offered = limits.laterSpeeds.filter((s) => speeds.includes(s));
  const later = offered.length > 0 ? offered : [1];
  const speedSelect = <SpeedSelect speeds={later} value={quizTry.rate} onChange={quizTry.setRate} />;

  if (phase === 'listening') {
    return (
      <div className={styles.controls}>
        <p className={styles.status}>
          <strong>{QUIZ_TEXT.listenNumber(listenNumber, limits.listens)}</strong>
          <span>
            {clock(quizTry.position)} / {clock(durationS)}
          </span>
        </p>
        {quizTry.ending ? (
          quizTry.endFailed ? (
            <p role="alert" className="alert-error">
              {QUIZ_TEXT.endFailed}{' '}
              <button type="button" className="btn btn-secondary" onClick={quizTry.retryEnd}>
                {QUIZ_TEXT.retry}
              </button>
            </p>
          ) : (
            <p role="status" className="hint">
              {QUIZ_TEXT.saving}
            </p>
          )
        ) : (
          <div className={styles.row}>
            {playing ? (
              <button type="button" className="btn" onClick={quizTry.pause}>
                {QUIZ_TEXT.pause}
              </button>
            ) : (
              <button type="button" className="btn" disabled={!ready} onClick={quizTry.listen}>
                {QUIZ_TEXT.resume}
              </button>
            )}
            {listenNumber > 1 && speedSelect}
          </div>
        )}
      </div>
    );
  }

  if (phase === 'final') {
    const left = Math.max(0, limits.shortPlays - (tryState?.shortPlaysUsed ?? 0));
    const part = session?.kind === 'part' ? session : null;
    return (
      <div className={styles.controls}>
        <h2 className={styles.heading}>{QUIZ_TEXT.shortParts}</h2>
        <p className="hint">{QUIZ_TEXT.shortLeft(left)}</p>
        <ul className={styles.parts}>
          {(tryState?.shortParts ?? []).map((p) => (
            <li key={p.startS}>
              <button
                type="button"
                className="btn btn-secondary"
                aria-current={part?.startS === p.startS ? 'true' : undefined}
                // While a part plays, another one would use a play by accident.
                disabled={!ready || left === 0 || quizTry.pending || (part !== null && playing)}
                onClick={() => quizTry.playPart(p)}
              >
                {clock(p.startS)}–{clock(p.endS)}
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.row}>
          {part &&
            (playing ? (
              <button type="button" className="btn" onClick={quizTry.pause}>
                {QUIZ_TEXT.pause}
              </button>
            ) : (
              <button type="button" className="btn" onClick={quizTry.resume}>
                {QUIZ_TEXT.resume}
              </button>
            ))}
          {speedSelect}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.controls}>
      {phase === 'before' && <p className="hint">{QUIZ_TEXT.rule(limits.listens)}</p>}
      <div className={styles.row}>
        <button type="button" className="btn" disabled={!ready || quizTry.submitting} onClick={quizTry.listen}>
          {QUIZ_TEXT.listen(listenNumber)}
        </button>
        {phase === 'between' && speedSelect}
      </div>
    </div>
  );
}
