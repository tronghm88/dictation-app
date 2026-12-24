import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useParams, useSearchParams } from 'react-router';
import { useApi } from '../../app/auth/AuthContext';
import { Modal } from '../../app/Modal';
import { roleQueryKey } from '../../app/role';
import { AudioUrlSourceContext } from '../../player/audioUrlSource';
import type { AudioUrlSource } from '../../player/audioUrlSource';
import { DesktopOnly, useIsDictationCapable } from '../lesson/DesktopOnly';
import { EditorGuardContext } from './editorGuard';
import type { SaveHandler } from './editorGuard';
import { createModeratorEditorApi, editorFailure } from './editorApi';
import type {
  EditorApi,
  EditorLesson,
  QuizEditorApi,
  QuizReportCore,
  SegmentReportCore,
  TimelineSaveResponse,
} from './editorApi';
import { QUIZ_TEXT, TEXT } from './editorText';
import { HistoryPanel } from './HistoryPanel';
import { InfoTab } from './InfoTab';
import { QuizTab } from './QuizTab';
import { TimelineTab } from './TimelineTab';
import { sentenceAt } from './timelineModel';
import type { Sentence } from '@dictation/timeline';
import styles from './editor.module.css';

export type EditorSection = 'info' | 'timeline' | 'quiz';

/** The sections in tab order. */
const SECTIONS: readonly EditorSection[] = ['info', 'timeline', 'quiz'];

const perSection = <T,>(value: (s: EditorSection) => T): Record<EditorSection, T> => ({
  info: value('info'),
  timeline: value('timeline'),
  quiz: value('quiz'),
});

/** Query key of the loaded lesson of the editor (per route family). */
export const editorLessonKey = (kind: EditorApi['kind'], videoId: string) => ['lesson-editor', kind, videoId] as const;

/**
 * Which sentence an editor link selects: the sentence number as shown ("Câu N", 1-based), a
 * stored sentence id (`segment`), or a time in seconds (`at`: the active sentence that covers it,
 * for a report on a retired sentence, FR-035).
 */
export type EditorTarget = number | { segment: string } | { at: number };

/**
 * Search part of an editor link: `?section=…` plus `&sentence=N`, `&segment=<id>` or `&at=<s>`
 * (see `EditorTarget`). The editor resolves `segment` and `at` once the lesson is loaded.
 */
export function editorSearch(section: EditorSection, target?: EditorTarget): string {
  const q = new URLSearchParams({ section });
  if (typeof target === 'number') q.set('sentence', String(target));
  else if (target && 'segment' in target) q.set('segment', target.segment);
  else if (target && Number.isFinite(target.at)) q.set('at', String(target.at));
  return `?${q.toString()}`;
}

/**
 * Index of the sentence an editor link selects (`?sentence`, `?segment`, `?at`), or `null` when
 * the link names none or the sentence is not found (then the editor selects the first one).
 * An unknown `segment` (retired since the link was made) falls back to `at` when given.
 */
export function resolveEditorTarget(
  params: URLSearchParams,
  sentences: ReadonlyArray<{ id?: string } & Sentence>,
): number | null {
  const n = Number(params.get('sentence'));
  if (params.has('sentence') && Number.isInteger(n) && n >= 1) return Math.min(n, sentences.length) - 1;
  const segment = params.get('segment');
  if (segment) {
    const i = sentences.findIndex((s) => s.id === segment);
    if (i >= 0) return i;
  }
  const raw = params.get('at');
  const t = raw === null || raw === '' ? Number.NaN : Number(raw);
  if (Number.isFinite(t) && t >= 0) return sentenceAt(sentences, t);
  return null;
}

/**
 * Route `/videos/:videoId/edit` of the learner app (moderators; spec 005 T054, T061). Desktop
 * only; the api decides who may edit (`403 not_moderator`).
 */
export function EditorPage() {
  const { videoId = '' } = useParams();
  const client = useApi();
  const api = useMemo(() => createModeratorEditorApi(client), [client]);
  const capable = useIsDictationCapable();
  const backTo = `/videos/${videoId}`;
  if (!capable) {
    return <DesktopOnly title={TEXT.desktopOnly} text={null} link={{ to: backTo, label: BACK_LABEL }} />;
  }
  return <LessonEditor api={api} videoId={videoId} backTo={backTo} />;
}

/** Not in ui-text: the link back to the lesson. */
const BACK_LABEL = '← Về bài học';

export interface LessonEditorProps {
  api: EditorApi<SegmentReportCore> & QuizEditorApi<QuizReportCore>;
  videoId: string;
  /** Where "← Về bài học" goes (the learner's lesson page, or the admin library row). */
  backTo: string;
}

type Pending = { kind: 'tab'; to: EditorSection } | { kind: 'leave' };

/**
 * The lesson editor (spec 005 FR-010, FR-011, research R10): header with the lesson title and three
 * tabs from `?section` — "Thông tin bài học", "Timeline" and "Câu hỏi" (spec 007) — each with its
 * own Save. Tabs stay mounted once opened (the hidden one keeps its saved state); switching tabs or
 * leaving the page with unsaved changes asks "Lưu" / "Bỏ thay đổi" / "Ở lại".
 * Used by both apps with their own `EditorApi` (the admin route of US5 passes its adapter).
 */
export function LessonEditor({ api, videoId, backTo }: LessonEditorProps) {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const section: EditorSection = SECTIONS.find((s) => s === params.get('section')) ?? 'timeline';
  // The link's sentence, read once: later URL changes (tab switch) do not move the selection.
  const [target] = useState(() => new URLSearchParams(params));
  const key = editorLessonKey(api.kind, videoId);
  const lesson = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.load(videoId, signal),
    // The editor holds drafts: never refetch behind the moderator's back.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const [dirty, setDirty] = useState(() => perSection(() => false));
  const onInfoDirty = useCallback((d: boolean) => setDirty((s) => (s.info === d ? s : { ...s, info: d })), []);
  const onTimelineDirty = useCallback(
    (d: boolean) => setDirty((s) => (s.timeline === d ? s : { ...s, timeline: d })),
    [],
  );
  const onQuizDirty = useCallback((d: boolean) => setDirty((s) => (s.quiz === d ? s : { ...s, quiz: d })), []);
  const anyDirty = SECTIONS.some((s) => dirty[s]);

  /** Save of each section, registered by the section (`useRegisterSave`). */
  const savers = useRef(perSection<SaveHandler | null>(() => null));
  const [canSave, setCanSave] = useState(() => perSection(() => false));
  const registerInfo = useCallback((h: SaveHandler | null) => {
    savers.current.info = h;
    setCanSave((s) => ({ ...s, info: h !== null }));
  }, []);
  const registerTimeline = useCallback((h: SaveHandler | null) => {
    savers.current.timeline = h;
    setCanSave((s) => ({ ...s, timeline: h !== null }));
  }, []);
  const registerQuiz = useCallback((h: SaveHandler | null) => {
    savers.current.quiz = h;
    setCanSave((s) => ({ ...s, quiz: h !== null }));
  }, []);

  /** Bumped to throw away a section's draft ("Bỏ thay đổi" in the guard). */
  const [epochs, setEpochs] = useState(() => perSection(() => 0));
  const [opened, setOpened] = useState(() => perSection((s) => s === section));
  // A section is mounted the first time it is shown, then kept (adjusting state while rendering).
  if (!opened[section]) setOpened((o) => ({ ...o, [section]: true }));

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => anyDirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const [tabPending, setPending] = useState<Pending | null>(null);
  const pending: Pending | null = tabPending ?? (blocker.state === 'blocked' ? { kind: 'leave' } : null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!anyDirty) return undefined;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyDirty]);

  const showSection = (to: EditorSection) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set('section', to);
        return next;
      },
      { replace: true },
    );

  const switchTo = (to: EditorSection) => {
    if (to === section) return;
    if (dirty[section]) setPending({ kind: 'tab', to });
    else showSection(to);
  };

  /** The section(s) the guard is about. */
  const guarded: EditorSection[] =
    pending?.kind === 'tab' ? [section] : SECTIONS.filter((s) => dirty[s]);

  const finish = (go: boolean) => {
    const p = pending;
    setPending(null);
    if (p?.kind === 'tab') {
      if (go) showSection(p.to);
    } else if (blocker.state === 'blocked') {
      if (go) blocker.proceed();
      else blocker.reset();
    }
  };

  const onGuardSave = async () => {
    setBusy(true);
    try {
      for (const s of guarded) {
        const ok = (await savers.current[s]?.()) ?? false;
        if (!ok) {
          // The section shows why; show it and stay.
          if (s !== section) showSection(s);
          finish(false);
          return;
        }
      }
      finish(true);
    } finally {
      setBusy(false);
    }
  };

  const onGuardDiscard = async () => {
    setBusy(true);
    try {
      if (pending?.kind === 'tab') {
        // Start the section again from the stored lesson (a save made in this tab is included).
        await queryClient.refetchQueries({ queryKey: key, exact: true });
        setEpochs((e) => ({ ...e, ...Object.fromEntries(guarded.map((s) => [s, e[s] + 1])) }));
        setDirty((d) => ({ ...d, ...Object.fromEntries(guarded.map((s) => [s, false])) }));
      }
      finish(true);
    } finally {
      setBusy(false);
    }
  };

  const onTimelineSaved = useCallback(
    (result: TimelineSaveResponse) => {
      queryClient.setQueryData<EditorLesson>(editorLessonKey(api.kind, videoId), (old) =>
        old ? { ...old, timeline: { ...old.timeline, version: result.version, sentences: result.sentences } } : old,
      );
    },
    [queryClient, api.kind, videoId],
  );

  /** A restore is a new version: show it and start the Timeline draft again from it. */
  const onRestored = useCallback(
    (result: TimelineSaveResponse) => {
      onTimelineSaved(result);
      setEpochs((e) => ({ ...e, timeline: e.timeline + 1 }));
    },
    [onTimelineSaved],
  );

  /** Audio links of the editor's player: the api's own source when it has one (the admin's). */
  const audioSource = useMemo<AudioUrlSource | null>(
    () => (api.getAudioUrl ? (id) => api.getAudioUrl!(id) : null),
    [api],
  );

  const roleGone = lesson.isError && editorFailure(lesson.error).kind === 'not_moderator';
  useEffect(() => {
    if (roleGone) void queryClient.invalidateQueries({ queryKey: roleQueryKey });
  }, [roleGone, queryClient]);

  if (lesson.isPending) {
    return (
      <p role="status" className="page-status">
        {TEXT.loading}
      </p>
    );
  }
  if (lesson.isError) {
    const f = editorFailure(lesson.error);
    const text =
      f.kind === 'not_found' ? TEXT.lessonRemoved : f.kind === 'not_moderator' ? TEXT.roleRemoved : TEXT.loadFailed;
    return (
      <section>
        <p role="alert" className="alert-error">
          {text}
        </p>
        <p>
          <Link to={backTo}>{BACK_LABEL}</Link>
          {f.kind === 'other' && (
            <>
              {' · '}
              <button type="button" className="btn btn-secondary" onClick={() => void lesson.refetch()}>
                {TEXT.retry}
              </button>
            </>
          )}
        </p>
      </section>
    );
  }

  const data = lesson.data;
  const firstSentence = resolveEditorTarget(target, data.timeline.sentences);
  const tab = (id: EditorSection, label: string) => (
    <button
      type="button"
      role="tab"
      id={`editor-tab-${id}`}
      aria-selected={section === id}
      aria-controls={`editor-panel-${id}`}
      tabIndex={section === id ? 0 : -1}
      className={`${styles.tab} ${section === id ? styles.tabActive : ''}`}
      onClick={() => switchTo(id)}
      onKeyDown={(e) => {
        const i = SECTIONS.indexOf(id);
        const n = SECTIONS.length;
        const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        document.getElementById(`editor-tab-${SECTIONS[to]}`)?.focus();
      }}
    >
      {label}
    </button>
  );

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <Link to={backTo} className={styles.back}>
          {BACK_LABEL}
        </Link>
        <h1>{data.video.title ?? 'Bài học'}</h1>
        <div role="tablist" aria-label="Phần của bài học" className={styles.tabs}>
          {tab('info', TEXT.tabInfo)}
          {tab('timeline', TEXT.tabTimeline)}
          {tab('quiz', QUIZ_TEXT.tab)}
        </div>
      </header>

      {opened.info && (
        <div
          role="tabpanel"
          id="editor-panel-info"
          aria-labelledby="editor-tab-info"
          hidden={section !== 'info'}
        >
          <EditorGuardContext.Provider value={registerInfo}>
            <InfoTab key={epochs.info} api={api} videoId={videoId} lesson={data} onDirtyChange={onInfoDirty} />
          </EditorGuardContext.Provider>
        </div>
      )}
      {opened.timeline && (
        <div
          role="tabpanel"
          id="editor-panel-timeline"
          aria-labelledby="editor-tab-timeline"
          hidden={section !== 'timeline'}
        >
          <EditorGuardContext.Provider value={registerTimeline}>
            <AudioUrlSourceContext.Provider value={audioSource}>
              <TimelineTab
                key={epochs.timeline}
                api={api}
                videoId={videoId}
                lesson={data}
                active={section === 'timeline'}
                initialSentence={firstSentence}
                onDirtyChange={onTimelineDirty}
                onSaved={onTimelineSaved}
              />
            </AudioUrlSourceContext.Provider>
            {api.restore && (
              <HistoryPanel
                api={api}
                videoId={videoId}
                currentVersion={data.timeline.version}
                blocked={dirty.timeline}
                onRestored={onRestored}
              />
            )}
          </EditorGuardContext.Provider>
        </div>
      )}

      {opened.quiz && (
        <div role="tabpanel" id="editor-panel-quiz" aria-labelledby="editor-tab-quiz" hidden={section !== 'quiz'}>
          <EditorGuardContext.Provider value={registerQuiz}>
            <QuizTab
              key={epochs.quiz}
              api={api}
              videoId={videoId}
              active={section === 'quiz'}
              onDirtyChange={onQuizDirty}
            />
          </EditorGuardContext.Provider>
        </div>
      )}

      {pending && (
        <Modal title={TEXT.unsaved} onClose={() => finish(false)} locked={busy}>
          <div className={styles.dialogActions}>
            {guarded.every((s) => canSave[s]) && (
              <button type="button" className="btn" disabled={busy} onClick={() => void onGuardSave()}>
                {TEXT.save}
              </button>
            )}
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void onGuardDiscard()}>
              {TEXT.discard}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => finish(false)}>
              {TEXT.stay}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
