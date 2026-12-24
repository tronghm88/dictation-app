// Second group "Câu hỏi quiz" of the reports view (spec 007 US5, FR-040, FR-041): learners' reports
// on quiz questions of library lessons, grouped by question. Accept removes the question (after a
// confirm dialog) and is final; dismiss can be reopened. Never a learner's answers or score.
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Modal } from '../../app/Modal';
import { roleQueryKey } from '../../app/role';
import { editorFailure } from './editorApi';
import type { EditorApi, QuizEditorApi, QuizReportCore, QuizReportPage, QuizReportStatus } from './editorApi';
import { REPORTS_TEXT as T, TEXT } from './editorText';
import { QuestionDetail } from './QuestionDetail';
import { WarningNotice } from './WarningNotice';
import styles from './reports.module.css';

/** Query key prefix of the quiz reports lists of one route family. */
export const quizReportsQueryKey = (kind: EditorApi['kind']) => ['quiz-reports', kind] as const;

type QuizReportsApi<Q extends QuizReportCore> = Pick<EditorApi, 'kind'> & QuizEditorApi<Q>;
type Group<Q extends QuizReportCore> = QuizReportPage<Q>['items'][number];

export interface QuizReportGroupProps<Q extends QuizReportCore> {
  api: QuizReportsApi<Q>;
  group: Group<Q>;
  editorHref: string;
  formatDate(iso: string): string;
  renderReporter?(report: Q): ReactNode;
  onChanged?(): void;
}

/** One reported question with its reports. */
export function QuizReportGroup<Q extends QuizReportCore>({
  api,
  group,
  editorHref,
  formatDate,
  renderReporter,
  onChanged,
}: QuizReportGroupProps<Q>) {
  const headingId = useId();
  // The warning is about accepting, which only an open report offers.
  const acceptable = group.reports.some((r) => r.status === 'open');
  return (
    <article aria-labelledby={headingId} className={styles.group}>
      <header className={styles.groupHeader}>
        <h3 id={headingId} className={styles.groupTitle}>
          {group.videoTitle ?? T.untitled}
        </h3>
        <span className={styles.count}>{T.count(group.count)}</span>
        <span className={styles.date}>{formatDate(group.latestAt)}</span>
        <Link to={editorHref} className={styles.open}>
          {T.openInEditor}
        </Link>
      </header>
      {group.changed && (
        <p className={styles.snapshot}>
          <span className={styles.changed}>{T.changedMark}</span>
        </p>
      )}
      {group.changed && acceptable && <WarningNotice>{T.questionChanged}</WarningNotice>}
      <QuestionDetail
        text={group.text}
        options={group.options}
        answerIdx={group.answerIdx}
        evidence={group.evidence}
      />
      <ul className={styles.reports}>
        {group.reports.map((r) => (
          <li key={r.id}>
            <QuizReportItem
              api={api}
              report={r}
              changed={group.changed}
              formatDate={formatDate}
              renderReporter={renderReporter}
              onChanged={onChanged}
            />
          </li>
        ))}
      </ul>
    </article>
  );
}

type QuizReportItemProps<Q extends QuizReportCore> = Omit<QuizReportGroupProps<Q>, 'group' | 'editorHref'> & {
  report: Q;
  /** The question was edited after the report. */
  changed: boolean;
};

function QuizReportItem<Q extends QuizReportCore>({
  api,
  report,
  changed,
  formatDate,
  renderReporter,
  onChanged,
}: QuizReportItemProps<Q>) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const reload = () => queryClient.invalidateQueries({ queryKey: quizReportsQueryKey(api.kind) });
  const change = useMutation({
    mutationFn: (status: QuizReportStatus) => api.setQuizReportStatus(report.id, status),
    onSuccess: async () => {
      setConfirming(false);
      onChanged?.();
      await reload();
    },
    onError: async (err) => {
      setConfirming(false);
      const f = editorFailure(err);
      if (f.kind === 'not_moderator') void queryClient.invalidateQueries({ queryKey: roleQueryKey });
      // Accepted by someone else, or gone: the list shows what is true now.
      else if (f.kind === 'not_found' || (f.kind === 'other' && f.code === 'report_final')) await reload();
    },
  });
  const failure = change.isError ? editorFailure(change.error) : null;
  const error = !failure
    ? null
    : failure.kind === 'not_moderator'
      ? TEXT.roleRemoved
      : failure.kind === 'other' && failure.code === 'report_final'
        ? T.reportFinal
        : TEXT.saveFailed;
  const busy = change.isPending;
  const button = (label: string, onClick: () => void) => (
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClick}>
      {label}
    </button>
  );

  return (
    <div className={styles.report}>
      <div className={styles.reportMeta}>
        <span>{renderReporter ? renderReporter(report) : T.reporter(report.reporterLabel)}</span>
        <span>{T.reason[report.reason]}</span>
        <span className={styles.date}>{formatDate(report.createdAt)}</span>
      </div>
      {report.note && <p className={styles.note}>{report.note}</p>}
      {report.status !== 'open' && (
        <p className="hint">{report.status === 'accepted' ? T.accepted : T.filterDismissed}</p>
      )}
      {report.status !== 'accepted' && (
        <div className={styles.actions}>
          {report.status === 'open' ? (
            <>
              {button(T.accept, () => setConfirming(true))}
              {button(T.dismiss, () => change.mutate('dismissed'))}
            </>
          ) : (
            button(T.reopen, () => change.mutate('open'))
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      {confirming && (
        <Modal title={T.acceptTitle} onClose={() => setConfirming(false)} locked={busy}>
          <p>{T.acceptBody}</p>
          {changed && <WarningNotice>{T.questionChanged}</WarningNotice>}
          <div className={styles.dialogActions}>
            {button(T.cancel, () => setConfirming(false))}
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => change.mutate('accepted')}>
              {T.accept}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
