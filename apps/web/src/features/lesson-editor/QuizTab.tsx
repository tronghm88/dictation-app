// "Câu hỏi" section of the lesson editor (spec 007 US5, FR-038, contracts/ui-text.md "Lesson
// editor"): the active questions of a library lesson with the correct option and the evidence,
// edit, delete and recreate. Learners' answers and scores are never part of it (FR-043).
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../../app/Modal';
import { roleQueryKey } from '../../app/role';
import { editorFailure } from './editorApi';
import type {
  EditorApi,
  EditorQuiz,
  EditorQuizQuestion,
  QuizEditorApi,
  QuizReportCore,
  SegmentReportCore,
} from './editorApi';
import { useRegisterSave } from './editorGuard';
import { QUIZ_TEXT as T, TEXT } from './editorText';
import { QuestionDetail } from './QuestionDetail';
import { WarningNotice } from './WarningNotice';
import styles from './quiz.module.css';

/** How often the quiz is read again while a `create_quiz` job is open. */
export const JOB_POLL_MS = 5000;
/** Limits of `QuizQuestionEditRequest`. */
export const MAX_QUESTION_LENGTH = 300;
export const MAX_OPTION_LENGTH = 200;

export const editorQuizKey = (kind: EditorApi['kind'], videoId: string) =>
  ['lesson-editor', 'quiz', kind, videoId] as const;

type QuizTabApi = Pick<EditorApi<SegmentReportCore>, 'kind'> & QuizEditorApi<QuizReportCore>;

interface Draft {
  id: string;
  text: string;
  options: string[];
  answerIdx: number;
}

const draftOf = (q: EditorQuizQuestion): Draft => ({
  id: q.id,
  text: q.text,
  options: [...q.options],
  answerIdx: q.answerIdx,
});

const isChanged = (d: Draft, q: EditorQuizQuestion) =>
  d.text !== q.text || d.answerIdx !== q.answerIdx || d.options.some((o, i) => o !== q.options[i]);

function draftProblem(d: Draft): string | null {
  const options = d.options.map((o) => o.trim());
  if (!d.text.trim() || options.some((o) => !o)) return T.emptyField;
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return T.sameChoices;
  return null;
}

export interface QuizTabProps {
  api: QuizTabApi;
  videoId: string;
  /** The section is shown: the quiz is read again (a save in another section may change it). */
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
}

export function QuizTab({ api, videoId, active, onDirtyChange }: QuizTabProps) {
  const ids = useId();
  const queryClient = useQueryClient();
  const key = editorQuizKey(api.kind, videoId);
  const quiz = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.quiz(videoId, signal),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    refetchInterval: (q) => (q.state.data?.jobOpen ? JOB_POLL_MS : false),
  });

  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'remove'; id: string } | { kind: 'recreate' } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The question whose "Sửa" button gets the focus back when its form closes. */
  const [focusId, setFocusId] = useState<string | null>(null);

  const questions = quiz.data?.questions ?? [];
  const edited = draft ? questions.find((q) => q.id === draft.id) : undefined;
  const dirty = draft !== null && edited !== undefined && isChanged(draft, edited);

  // The edited question left the list (another person, or a new quiz): close its form.
  if (draft && quiz.data && !edited) {
    setDraft(null);
    setMessage(T.changed);
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const { refetch } = quiz;
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void refetch();
    wasActive.current = active;
  }, [active, refetch]);

  useEffect(() => {
    if (focusId && !draft) document.getElementById(`${ids}-edit-${focusId}`)?.focus();
  }, [focusId, draft, ids]);

  const failureKind = quiz.isError ? editorFailure(quiz.error).kind : null;
  useEffect(() => {
    if (failureKind === 'not_moderator') void queryClient.invalidateQueries({ queryKey: roleQueryKey });
  }, [failureKind, queryClient]);

  const setData = (change: (old: EditorQuiz) => EditorQuiz) =>
    queryClient.setQueryData<EditorQuiz>(key, (old) => (old ? change(old) : old));

  /** Shows why a write failed; a question that is gone or changed reloads the list. */
  async function failed(err: unknown): Promise<void> {
    const f = editorFailure(err);
    if (f.kind === 'not_moderator') {
      void queryClient.invalidateQueries({ queryKey: roleQueryKey });
      setMessage(TEXT.roleRemoved);
    } else if (f.kind === 'not_found' || (f.kind === 'other' && f.code === 'question_changed')) {
      setDraft(null);
      setMessage(T.changed);
      await refetch();
    } else if (f.kind === 'other' && f.status === 422) {
      setMessage(T.invalid);
    } else {
      setMessage(TEXT.saveFailed);
    }
  }

  function closeForm() {
    setFocusId(draft?.id ?? null);
    setDraft(null);
    setFormError(null);
  }

  /** Saves the open form; `true` when nothing is left unsaved (also used by the leave dialog). */
  async function persist(): Promise<boolean> {
    if (busy) return false;
    if (!draft || !dirty) return true;
    const problem = draftProblem(draft);
    setFormError(problem);
    if (problem) return false;
    setBusy(true);
    setMessage(null);
    try {
      const saved = await api.editQuizQuestion(draft.id, {
        text: draft.text.trim(),
        options: draft.options.map((o) => o.trim()),
        answerIdx: draft.answerIdx,
      });
      setDraft(null);
      setFocusId(saved.id);
      setData((old) => ({ ...old, questions: old.questions.map((q) => (q.id === draft.id ? saved : q)) }));
      return true;
    } catch (err) {
      await failed(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // The guard dialog needs a stable handler; it always calls the latest `persist`.
  const persistRef = useRef(persist);
  useEffect(() => {
    persistRef.current = persist;
  });
  const guardSave = useCallback(() => persistRef.current(), []);
  useRegisterSave(guardSave);

  function save(e: FormEvent) {
    e.preventDefault();
    if (!dirty) closeForm();
    else void persist();
  }

  async function remove(id: string) {
    setBusy(true);
    setMessage(null);
    try {
      await api.removeQuizQuestion(id);
      setData((old) => ({ ...old, questions: old.questions.filter((q) => q.id !== id) }));
    } catch (err) {
      await failed(err);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function recreate() {
    setBusy(true);
    setMessage(null);
    try {
      await api.recreateQuiz(videoId);
      setData((old) => ({ ...old, jobOpen: true }));
      await refetch();
    } catch (err) {
      // Here a 404 is about the lesson, not about one question.
      if (editorFailure(err).kind === 'not_found') setMessage(TEXT.lessonRemoved);
      else await failed(err);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  if (quiz.isPending) {
    return (
      <p role="status" className="page-status">
        {T.loading}
      </p>
    );
  }
  if (!quiz.data) {
    const text =
      failureKind === 'not_found'
        ? TEXT.lessonRemoved
        : failureKind === 'not_moderator'
          ? TEXT.roleRemoved
          : T.loadFailed;
    return (
      <p role="alert" className="alert-error">
        {text}{' '}
        {failureKind === 'other' && (
          <button type="button" className="btn btn-secondary" onClick={() => void refetch()}>
            {TEXT.retry}
          </button>
        )}
      </p>
    );
  }

  const data = quiz.data;
  const emptyText =
    data.state === 'preparing'
      ? T.preparing
      : data.state === 'ready'
        ? T.noQuestions
        : data.level === null
          ? T.unavailable
          : T.noQuestions;

  const form = (d: Draft, n: number) => (
    <form className={styles.form} aria-label={T.editQuestion(n)} onSubmit={save} noValidate>
      <div className="field">
        <label className="field-label" htmlFor={`${ids}-text`}>
          {T.questionField}
        </label>
        <textarea
          id={`${ids}-text`}
          className="input"
          rows={2}
          maxLength={MAX_QUESTION_LENGTH}
          disabled={busy}
          autoFocus
          value={d.text}
          onChange={(e) => setDraft({ ...d, text: e.target.value })}
        />
      </div>
      <fieldset className={styles.fieldset} disabled={busy}>
        <legend className="field-label">{T.choicesLegend}</legend>
        {d.options.map((option, i) => (
          <div key={i} className={styles.choiceRow}>
            <label htmlFor={`${ids}-option-${i}`}>{T.choiceField(i + 1)}</label>
            <input
              id={`${ids}-option-${i}`}
              className="input"
              type="text"
              maxLength={MAX_OPTION_LENGTH}
              value={option}
              onChange={(e) =>
                setDraft({ ...d, options: d.options.map((o, j) => (j === i ? e.target.value : o)) })
              }
            />
            <label className={styles.radio}>
              <input
                type="radio"
                name={`${ids}-answer`}
                aria-label={T.choiceIsCorrect(i + 1)}
                checked={d.answerIdx === i}
                onChange={() => setDraft({ ...d, answerIdx: i })}
              />
              {T.correct}
            </label>
          </div>
        ))}
      </fieldset>
      {formError && (
        <p role="alert" className="alert-error">
          {formError}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={closeForm}>
          {T.cancel}
        </button>
        <button type="submit" className="btn" disabled={busy}>
          {TEXT.save}
        </button>
      </div>
    </form>
  );

  return (
    <div className={styles.quiz}>
      {data.outOfDate && <WarningNotice role="status">{T.outOfDate}</WarningNotice>}
      {data.levelDiffers && <WarningNotice role="status">{T.levelDiffers}</WarningNotice>}
      <div className={styles.toolbar}>
        <button
          type="button"
          className="btn"
          disabled={busy || dirty || data.jobOpen}
          onClick={() => setConfirm({ kind: 'recreate' })}
        >
          {T.recreate}
        </button>
        {data.level && <p className="hint">{T.quizLevel(data.level)}</p>}
        {data.jobOpen && <p role="status">{T.jobOpen}</p>}
        {data.state === 'off' && <p className="hint">{T.off}</p>}
      </div>
      {message && (
        <p role="alert" className="alert-error">
          {message}
        </p>
      )}
      {questions.length === 0 ? (
        <p className="hint">{emptyText}</p>
      ) : (
        <ol className={styles.questions}>
          {questions.map((q, i) => (
            <li key={q.id}>
              <article className={styles.card} aria-labelledby={`${ids}-q-${q.id}`}>
                <header className={styles.cardHeader}>
                  <h2 id={`${ids}-q-${q.id}`}>{T.question(i + 1)}</h2>
                  {draft?.id !== q.id && (
                    <>
                      <button
                        type="button"
                        id={`${ids}-edit-${q.id}`}
                        className="btn btn-secondary"
                        disabled={busy || dirty}
                        onClick={() => {
                          setFormError(null);
                          setMessage(null);
                          setDraft(draftOf(q));
                        }}
                      >
                        {T.edit}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => setConfirm({ kind: 'remove', id: q.id })}
                      >
                        {T.remove}
                      </button>
                    </>
                  )}
                </header>
                {draft?.id === q.id ? (
                  form(draft, i + 1)
                ) : (
                  <QuestionDetail text={q.text} options={q.options} answerIdx={q.answerIdx} evidence={q.evidence} />
                )}
              </article>
            </li>
          ))}
        </ol>
      )}

      {confirm && (
        <Modal
          title={confirm.kind === 'remove' ? T.removeTitle : T.recreateTitle}
          onClose={() => setConfirm(null)}
          locked={busy}
        >
          <p>{confirm.kind === 'remove' ? T.removeBody : T.recreateBody}</p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirm(null)}>
              {T.cancel}
            </button>
            {confirm.kind === 'remove' ? (
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove(confirm.id)}>
                {T.removeConfirm}
              </button>
            ) : (
              <button type="button" className="btn" disabled={busy} onClick={() => void recreate()}>
                {T.recreate}
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
