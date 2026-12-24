import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../../app/auth/AuthContext';
import { editLessonPath } from '../../app/EditLessonLink';
import { openReportCountKey } from '../../app/reportCount';
import { roleQueryKey } from '../../app/role';
import { editorSearch } from './EditorPage';
import { createModeratorEditorApi, editorFailure } from './editorApi';
import type {
  EditorApi,
  QuizEditorApi,
  QuizReportCore,
  QuizReportStatus,
  ReportPage,
  SegmentReportCore,
  SegmentReportStatus,
} from './editorApi';
import { REPORTS_TEXT as T, TEXT } from './editorText';
import { QuizReportGroup, quizReportsQueryKey } from './QuizReports';
import styles from './reports.module.css';

/** Groups per page of `GET {reports}` (contracts/editor-api.md). */
export const REPORT_PAGE_SIZE = 50;

/** Longest status note (`ReportStatusRequest.note`). */
export const STATUS_NOTE_MAX = 500;

/** Query key prefix of the reports lists of one route family. */
export const reportsQueryKey = (kind: EditorApi['kind']) => ['segment-reports', kind] as const;

type Group<R extends SegmentReportCore> = ReportPage<R>['items'][number];

const STATUSES: readonly SegmentReportStatus[] = ['open', 'resolved', 'dismissed'];

/** The status filter for quiz reports: "Đã xử lý" = accepted. */
const QUIZ_STATUS: Record<SegmentReportStatus, QuizReportStatus> = {
  open: 'open',
  resolved: 'accepted',
  dismissed: 'dismissed',
};

/** A page number from the URL; 1 when absent or not a positive integer. */
const pageFrom = (raw: string | null) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

const isStatus = (v: string | null): v is SegmentReportStatus =>
  v !== null && (STATUSES as readonly string[]).includes(v);

const formatDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
};

/**
 * Editor link of a report group (FR-035): the reported sentence by id while it is active; when it
 * was retired, `at` = its start at report time, and the editor selects the active sentence that
 * covers that time (`sentenceAt`, computed from the loaded lesson). The api gives no index of the
 * active sentence, and `idx` is the reported row's own number.
 */
export function reportEditorSearch(
  group: Pick<Group<SegmentReportCore>, 'segmentId' | 'retired' | 'snapshotStart'>,
): string {
  return group.retired
    ? editorSearch('timeline', { at: group.snapshotStart })
    : editorSearch('timeline', { segment: group.segmentId });
}

export interface ReportsViewProps<R extends SegmentReportCore, Q extends QuizReportCore> {
  api: EditorApi<R> & QuizEditorApi<Q>;
  /** Path of a lesson's editor (learner: `/videos/:id/edit`, admin: `/admin/library/:id/edit`). */
  editorPath(videoId: string): string;
  /** Who reported (default "Người báo: {reporterLabel}"); the admin adds the full email (FR-034). */
  renderReporter?(report: R): ReactNode;
  /** The same for a quiz question report. */
  renderQuizReporter?(report: Q): ReactNode;
  /** Called after a status change (for example to refresh a nav badge). */
  onChanged?(): void;
}

/**
 * Route `/moderation/reports` of the learner app (spec 005 US4, T076, T077): the reports view
 * over the moderator routes. The api allows only moderators (`403 not_moderator`).
 */
export function ReportsPage() {
  const client = useApi();
  const api = useMemo(() => createModeratorEditorApi(client), [client]);
  const queryClient = useQueryClient();
  const onChanged = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: openReportCountKey });
  }, [queryClient]);
  return <ReportsView api={api} editorPath={editLessonPath} onChanged={onChanged} />;
}

/**
 * Wrong-answer reports on library lessons (spec 005 US4, FR-033 to FR-037, research R9): filters
 * by status (open by default) and by lesson, rows grouped by sentence, newest first, 50 groups per
 * page. A second group holds the quiz question reports (spec 007 FR-040) with the same filters and
 * its own pages. Moderators see only `reporterLabel` (FR-034). Filters live in the URL, so "back"
 * from the editor keeps them. Used by both apps with their own `EditorApi`.
 */
export function ReportsView<R extends SegmentReportCore, Q extends QuizReportCore>({
  api,
  editorPath,
  renderReporter,
  renderQuizReporter,
  onChanged,
}: ReportsViewProps<R, Q>) {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const statusParam = params.get('status');
  const status: SegmentReportStatus = isStatus(statusParam) ? statusParam : 'open';
  const videoId = params.get('videoId') || undefined;
  const page = pageFrom(params.get('page'));
  const quizPage = pageFrom(params.get('qpage'));
  const lessonSelectId = useId();
  const quizHeadingId = useId();

  const list = useQuery({
    queryKey: [...reportsQueryKey(api.kind), { status, videoId: videoId ?? null, page }],
    queryFn: ({ signal }) => api.reports({ status, videoId, page }, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const quizList = useQuery({
    queryKey: [...quizReportsQueryKey(api.kind), { status, videoId: videoId ?? null, page: quizPage }],
    queryFn: ({ signal }) => api.quizReports({ status: QUIZ_STATUS[status], videoId, page: quizPage }, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });

  // Lessons offered by the "Bài học" filter: every lesson seen in an answer (the api has no list
  // of lessons with reports), kept while the page is open.
  const [lessons, setLessons] = useState<ReadonlyMap<string, string>>(new Map());
  const missing = [...(list.data?.items ?? []), ...(quizList.data?.items ?? [])].filter(
    (g) => !lessons.has(g.videoId),
  );
  if (missing.length > 0) {
    // Adjusting state while rendering (no effect): runs once per new answer.
    const next = new Map(lessons);
    for (const g of missing) next.set(g.videoId, g.videoTitle ?? T.untitled);
    setLessons(next);
  }

  const failure = list.isError ? editorFailure(list.error) : null;
  const quizFailure = quizList.isError ? editorFailure(quizList.error) : null;
  const roleGone = failure?.kind === 'not_moderator' || quizFailure?.kind === 'not_moderator';
  useEffect(() => {
    if (roleGone) void queryClient.invalidateQueries({ queryKey: roleQueryKey });
  }, [roleGone, queryClient]);

  const setFilter = (name: 'status' | 'videoId' | 'page' | 'qpage', value: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value === null) next.delete(name);
      else next.set(name, value);
      if (name === 'status' || name === 'videoId') {
        next.delete('page');
        next.delete('qpage');
      }
      return next;
    });

  const statusLabel: Record<SegmentReportStatus, string> = {
    open: T.filterOpen,
    resolved: T.filterResolved,
    dismissed: T.filterDismissed,
  };

  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / REPORT_PAGE_SIZE)) : 1;
  const quizData = quizList.data;
  const quizPages = quizData ? Math.max(1, Math.ceil(quizData.total / REPORT_PAGE_SIZE)) : 1;
  const selectedTitle = videoId ? (lessons.get(videoId) ?? T.untitled) : null;

  return (
    <section className={styles.page}>
      <h1>{T.title}</h1>
      <div className={styles.filters}>
        <div role="group" aria-label={T.statusGroup} className={styles.statusGroup}>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn ${s === status ? '' : 'btn-secondary'}`}
              aria-pressed={s === status}
              onClick={() => setFilter('status', s === 'open' ? null : s)}
            >
              {statusLabel[s]}
            </button>
          ))}
        </div>
        <div className={styles.lessonFilter}>
          <label htmlFor={lessonSelectId} className="field-label">
            {T.filterLesson}
          </label>
          <select
            id={lessonSelectId}
            className="input"
            value={videoId ?? ''}
            onChange={(e) => setFilter('videoId', e.target.value || null)}
          >
            <option value="">{T.allLessons}</option>
            {videoId && !lessons.has(videoId) && <option value={videoId}>{selectedTitle}</option>}
            {[...lessons].map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {list.isPending && (
        <p role="status" className="page-status">
          {T.loading}
        </p>
      )}
      {failure && (
        <p role="alert" className="alert-error">
          {failure.kind === 'not_moderator' ? TEXT.roleRemoved : T.loadFailed}
          {failure.kind !== 'not_moderator' && (
            <>
              {' '}
              <button type="button" className="btn btn-secondary" onClick={() => void list.refetch()}>
                {TEXT.retry}
              </button>
            </>
          )}
        </p>
      )}
      {data && !failure && data.items.length === 0 && <p className="hint">{T.empty}</p>}
      {data && !failure && data.items.length > 0 && (
        <ul className={styles.groups} aria-busy={list.isPlaceholderData}>
          {data.items.map((g) => (
            <li key={g.segmentId}>
              <ReportGroup
                api={api}
                group={g}
                editorHref={`${editorPath(g.videoId)}${reportEditorSearch(g)}`}
                renderReporter={renderReporter}
                onChanged={onChanged}
              />
            </li>
          ))}
        </ul>
      )}
      {data && !failure && pages > 1 && (
        <Pager label={T.pagination} page={page} pages={pages} onPage={(v) => setFilter('page', v)} />
      )}
      {roleGone && !failure && (
        <p role="alert" className="alert-error">
          {TEXT.roleRemoved}
        </p>
      )}

      <section aria-labelledby={quizHeadingId} className={styles.quizSection}>
        <h2 id={quizHeadingId}>{T.quizTitle}</h2>
        {quizList.isPending && (
          <p role="status" className="page-status">
            {T.quizLoading}
          </p>
        )}
        {quizFailure && quizFailure.kind !== 'not_moderator' && (
          <p role="alert" className="alert-error">
            {T.quizLoadFailed}{' '}
            <button type="button" className="btn btn-secondary" onClick={() => void quizList.refetch()}>
              {TEXT.retry}
            </button>
          </p>
        )}
        {quizData && !quizFailure && quizData.items.length === 0 && <p className="hint">{T.quizEmpty}</p>}
        {quizData && !quizFailure && quizData.items.length > 0 && (
          <ul className={styles.groups} aria-busy={quizList.isPlaceholderData}>
            {quizData.items.map((g) => (
              <li key={g.questionId}>
                <QuizReportGroup
                  api={api}
                  group={g}
                  editorHref={`${editorPath(g.videoId)}${editorSearch('quiz')}`}
                  formatDate={formatDate}
                  renderReporter={renderQuizReporter}
                  onChanged={onChanged}
                />
              </li>
            ))}
          </ul>
        )}
        {quizData && !quizFailure && quizPages > 1 && (
          <Pager
            label={T.quizPagination}
            page={quizPage}
            pages={quizPages}
            onPage={(v) => setFilter('qpage', v)}
          />
        )}
      </section>
    </section>
  );
}

interface PagerProps {
  label: string;
  page: number;
  pages: number;
  /** The new value of the page parameter; `null` = page 1. */
  onPage(value: string | null): void;
}

function Pager({ label, page, pages, onPage }: PagerProps) {
  return (
    <nav aria-label={label} className={styles.pager}>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={page <= 1}
        onClick={() => onPage(page - 1 <= 1 ? null : String(page - 1))}
      >
        {T.prevPage}
      </button>
      <span>{T.pageOf(page, pages)}</span>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={page >= pages}
        onClick={() => onPage(String(page + 1))}
      >
        {T.nextPage}
      </button>
    </nav>
  );
}

interface ReportGroupProps<R extends SegmentReportCore> {
  api: EditorApi<R>;
  group: Group<R>;
  editorHref: string;
  renderReporter?(report: R): ReactNode;
  onChanged?(): void;
}

/** One reported sentence with its reports (FR-033). */
function ReportGroup<R extends SegmentReportCore>({
  api,
  group,
  editorHref,
  renderReporter,
  onChanged,
}: ReportGroupProps<R>) {
  const headingId = useId();
  return (
    <article aria-labelledby={headingId} className={styles.group}>
      <header className={styles.groupHeader}>
        <h2 id={headingId} className={styles.groupTitle}>
          <span>{group.videoTitle ?? T.untitled}</span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span>{T.sentence(group.idx + 1)}</span>
        </h2>
        <span className={styles.count}>{T.count(group.count)}</span>
        <span className={styles.date}>{formatDate(group.latestAt)}</span>
        <Link to={editorHref} className={styles.open}>
          {T.openInEditor}
        </Link>
      </header>
      <p className={styles.snapshot}>
        {group.retired && <span className={styles.changed}>{T.changedMark}</span>}
        {group.retired && ' '}
        <q>{group.snapshotText}</q>
      </p>
      {group.retired && <p className="hint">{T.retired}</p>}
      <ul className={styles.reports}>
        {group.reports.map((r) => (
          <li key={r.id}>
            <ReportItem api={api} report={r} renderReporter={renderReporter} onChanged={onChanged} />
          </li>
        ))}
      </ul>
    </article>
  );
}

interface ReportItemProps<R extends SegmentReportCore> {
  api: EditorApi<R>;
  report: R;
  renderReporter?(report: R): ReactNode;
  onChanged?(): void;
}

/** One report with its status actions and an optional note (FR-036). */
function ReportItem<R extends SegmentReportCore>({ api, report, renderReporter, onChanged }: ReportItemProps<R>) {
  const queryClient = useQueryClient();
  const noteId = useId();
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const change = useMutation({
    mutationFn: (status: SegmentReportStatus) => {
      const text = note.trim();
      return api.setReportStatus(report.id, { status, note: text === '' ? null : text.slice(0, STATUS_NOTE_MAX) });
    },
    onSuccess: async () => {
      setNote('');
      setNoteOpen(false);
      onChanged?.();
      await queryClient.invalidateQueries({ queryKey: reportsQueryKey(api.kind) });
    },
    onError: (err) => {
      if (editorFailure(err).kind === 'not_moderator') void queryClient.invalidateQueries({ queryKey: roleQueryKey });
    },
  });
  const error = change.isError
    ? editorFailure(change.error).kind === 'not_moderator'
      ? TEXT.roleRemoved
      : TEXT.saveFailed
    : null;
  const busy = change.isPending;
  const action = (status: SegmentReportStatus, label: string) => (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={busy}
      onClick={() => change.mutate(status)}
    >
      {label}
    </button>
  );

  return (
    <div className={styles.report}>
      <div className={styles.reportMeta}>
        <span>{renderReporter ? renderReporter(report) : T.reporter(report.reporterLabel)}</span>
        <span>{T.kind[report.kind]}</span>
        <span className={styles.date}>{formatDate(report.createdAt)}</span>
      </div>
      {report.note && <p className={styles.note}>{report.note}</p>}
      {report.status !== 'open' && (
        <p className="hint">
          {report.status === 'resolved' ? T.filterResolved : T.filterDismissed}
          {report.statusChangedAt && ` · ${formatDate(report.statusChangedAt)}`}
          {report.statusNote && ` · ${T.notePrefix}${report.statusNote}`}
        </p>
      )}
      <div className={styles.actions}>
        {report.status === 'open' ? (
          <>
            {action('resolved', T.resolve)}
            {action('dismissed', T.dismiss)}
          </>
        ) : (
          action('open', T.reopen)
        )}
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={noteOpen}
          aria-controls={noteOpen ? noteId : undefined}
          onClick={() => setNoteOpen((o) => !o)}
        >
          {T.note}
        </button>
      </div>
      {noteOpen && (
        <div className="field">
          <label htmlFor={noteId} className="field-label">
            {T.note}
          </label>
          <textarea
            id={noteId}
            className="input"
            value={note}
            maxLength={STATUS_NOTE_MAX}
            rows={2}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
    </div>
  );
}
