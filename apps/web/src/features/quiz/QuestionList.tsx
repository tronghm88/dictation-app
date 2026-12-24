import { useId } from 'react';
import type { QuizAnswers, QuizQuestion } from '../../api';
import { QUIZ_TEXT } from './quizText';
import styles from './quiz.module.css';

interface QuestionListProps {
  questions: readonly QuizQuestion[];
  answers: QuizAnswers;
  onChoose(questionId: string, option: number): void;
  disabled?: boolean;
}

/** One radio group per question: native keyboard and touch, editable while listening (FR-016). */
export function QuestionList({ questions, answers, onChoose, disabled = false }: QuestionListProps) {
  const name = useId();
  return (
    <ol className={styles.questions} aria-label={QUIZ_TEXT.questions}>
      {questions.map((q, i) => (
        <li key={q.id}>
          <fieldset className={styles.question} disabled={disabled}>
            <legend className={styles.legend}>
              {i + 1}. {q.text}
            </legend>
            {q.options.map((option, j) => (
              <label key={j} className={styles.option}>
                <input
                  type="radio"
                  name={`${name}-${q.id}`}
                  checked={answers[q.id] === j}
                  onChange={() => onChoose(q.id, j)}
                />
                <span>{option}</span>
              </label>
            ))}
          </fieldset>
        </li>
      ))}
    </ol>
  );
}
