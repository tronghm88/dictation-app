// One quiz question as moderators and admins see it (spec 007): the text, the three options with
// the correct one marked by icon and text, and the evidence sentences. Used by the editor's
// "Câu hỏi" section and by the reports view.
import type { components } from '@dictation/contracts';
import { QUIZ_TEXT as T } from './editorText';
import { formatClock } from './timeFormat';
import styles from './quiz.module.css';

export interface QuestionDetailProps {
  text: string;
  options: readonly string[];
  answerIdx: number;
  evidence: ReadonlyArray<components['schemas']['QuizSentenceTime']>;
}

/** `65.2` → `1:05`. */
const time = (s: number) => formatClock(s).split(',')[0];

export function QuestionDetail({ text, options, answerIdx, evidence }: QuestionDetailProps) {
  return (
    <div className={styles.detail}>
      <p className={styles.questionText}>{text}</p>
      <ul className={styles.choices} aria-label={T.choices}>
        {options.map((option, i) => (
          <li key={option} className={i === answerIdx ? styles.choiceCorrect : styles.choice}>
            <span>{option}</span>
            {i === answerIdx && (
              <span className={styles.correctMark}>
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                  <path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" strokeWidth="2.5" />
                </svg>
                {T.correct}
              </span>
            )}
          </li>
        ))}
      </ul>
      {evidence.length > 0 && (
        <>
          <p className={styles.label}>{T.evidence}</p>
          <ul className={styles.evidence}>
            {evidence.map((e) => (
              <li key={`${e.start}-${e.end}`}>
                <span className={styles.time}>{time(e.start)}</span> <q>{e.text}</q>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
