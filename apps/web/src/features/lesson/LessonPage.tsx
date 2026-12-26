import { startTransition, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { isApiError } from '../../api';
import type { LessonTab, Quiz } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import type { LessonFrom } from '../listening/LessonTile';
import { QuizPanel } from '../quiz/QuizPanel';
import { quizQuery } from '../quiz/quizQuery';
import { ShadowingPanel } from '../shadowing/ShadowingPanel';
import { LESSON_REMOVED } from '../videos/videosQuery';
import type { ListNotice } from '../videos/videosQuery';
import { DesktopOnly, useIsDictationCapable } from './DesktopOnly';
import { DictationPanel, lessonQuery } from './DictationPanel';
import { LessonTabs, lessonPanelId, lessonTabId, LESSON_TAB_IDS } from './LessonTabs';
import { LevelEstimatePanel } from './LevelEstimatePanel';
import { toLessonData } from './lessonModel';
import styles from './lesson.module.css';

const asTab = (value: string | null): LessonTab | null => LESSON_TAB_IDS.find((id) => id === value) ?? null;

/** The lesson page (US2, T075): listening quiz (spec 007), dictation and shadowing (spec 008). */
export function LessonPage() {
  const { videoId = '' } = useParams();
  return <LessonShell key={videoId} videoId={videoId} />;
}

/** After this long without an answer to the quiz read, dictation is shown without it. */
export const QUIZ_WAIT_MS = 3000;

/** FR-032: the tab used last on the lesson, else by what the learner has done with it. */
function defaultTabOf(quiz: Quiz, capable: boolean): LessonTab {
  const hasQuiz = quiz.state === 'ready';
  // On a phone a lesson with a quiz always opens on it: dictation needs a computer.
  if (!capable) return hasQuiz ? 'quiz' : (quiz.lastTab ?? 'quiz');
  return quiz.lastTab ?? (quiz.hasDictationProgress || !hasQuiz ? 'dictation' : 'quiz');
}

/**
 * Header and tabs around the panels. Dictation never depends on the quiz (constitution VI): while
 * the quiz read fails or takes too long, there are no tabs and the page is dictation alone, desktop
 * only (FR-082), as before the quiz. With the quiz switched off there are tabs without the quiz.
 */
function LessonShell({ videoId }: { videoId: string }) {
  const api = useApi();
  const capable = useIsDictationCapable();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const requested = asTab(params.get('tab'));
  const quiz = useQuery(quizQuery(api, videoId));
  // The lesson carries the transcript, so it is downloaded only for dictation (FR-021): by the
  // panel when it is built (that covers a quiz that is off, failed or slow). The page reads it
  // here, beside the quiz, only for a `?tab=dictation` link; else it just sees what the panel
  // read, for the reasons of a level estimate.
  const lesson = useQuery({ ...lessonQuery(api, videoId), enabled: capable && requested === 'dictation' });

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), QUIZ_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  /** Dictation was shown without waiting for the quiz. */
  const [fellBack, setFellBack] = useState(false);
  /** The learner has used that page: a late answer must not change it any more. */
  const [touched, setTouched] = useState(false);
  if (!fellBack && capable && !quiz.data && (quiz.isError || slow)) setFellBack(true);
  /** Decided once, when a late answer arrives. */
  const [keepPlain, setKeepPlain] = useState<boolean | null>(null);
  if (fellBack && quiz.data && keepPlain === null) setKeepPlain(touched);
  const waitingLate = fellBack && !quiz.data;
  useEffect(() => {
    if (!waitingLate) return;
    // A transition: an urgent update here would render between this listener and the input's own
    // `onChange` and reset the box, losing what the learner typed.
    const onTouch = () => startTransition(() => setTouched(true));
    const events = ['keydown', 'pointerdown', 'input'] as const;
    for (const name of events) document.addEventListener(name, onTouch, true);
    return () => {
      for (const name of events) document.removeEventListener(name, onTouch, true);
    };
  }, [waitingLate]);

  /** The quiz read the tabs are built from; `null` shows the page without tabs. */
  const data = quiz.data && !keepPlain ? quiz.data : null;
  const tabs = LESSON_TAB_IDS.filter((id) => id !== 'quiz' || data?.state !== 'off');
  /** Fixed once: neither a resized window nor a new read may change the tab during practice. */
  const [defaultTab, setDefaultTab] = useState<{ tab: LessonTab; remember: boolean } | null>(null);
  // Tabs that come late are added around dictation, without leaving it. Worked out in this render
  // already: a first pass on the wrong tab would build its panel. An automatic tab is remembered
  // only when there was a quiz to choose: else the quiz would never be suggested later (FR-032).
  const first =
    defaultTab ??
    (data
      ? {
          tab: fellBack ? ('dictation' as const) : defaultTabOf(data, capable),
          remember: !fellBack && data.state === 'ready',
        }
      : null);
  if (defaultTab === null && first !== null) setDefaultTab(first);
  const chosen: LessonTab = data ? (requested ?? first?.tab ?? 'dictation') : 'dictation';
  // A remembered or linked quiz tab, on a lesson that has none now.
  const tab: LessonTab = tabs.includes(chosen) ? chosen : 'dictation';

  const shownTab = data ? tab : null;
  /** A tab the learner chose (a click, or a `?tab=` link) is always remembered. */
  const remember = requested !== null || first?.remember === true;
  const savedTab = useRef<LessonTab | null>(null);
  useEffect(() => {
    // The dictation and shadowing tabs of a phone are only notes: they were not used.
    if (!shownTab || !remember || (shownTab !== 'quiz' && !capable)) return;
    if (savedTab.current === shownTab) return;
    savedTab.current = shownTab;
    api.saveLessonTab(videoId, shownTab).catch(() => undefined);
  }, [api, videoId, shownTab, remember, capable]);

  const [opened, setOpened] = useState<ReadonlySet<LessonTab>>(() => new Set());

  const loading = (
    <p role="status" className="page-status">
      Đang tải bài học…
    </p>
  );
  if (capable) {
    if (quiz.isPending && !fellBack) return loading;
  } else {
    if (quiz.isPending) return loading;
    // Without a quiz a phone has no exercise to offer.
    if (!data || data.state === 'off') {
      // On a phone the quiz is the only exercise: a failed read must be possible to repeat.
      const status = isApiError(quiz.error) ? quiz.error.status : 0;
      if (quiz.isError && status !== 404 && status !== 409) {
        return <QuizReadError onRetry={() => void quiz.refetch()} />;
      }
      return <DesktopOnly />;
    }
  }

  /** The quiz refused a call: read it again. A lesson removed meanwhile ends the page. */
  const reloadQuiz = () => {
    void quiz.refetch().then(({ error }) => {
      if (!isApiError(error) || error.status !== 404) return;
      const state: ListNotice = { notice: LESSON_REMOVED };
      void navigate('/videos', { replace: true, state });
    });
  };

  // A panel is built when its tab is first opened and then kept (typed text, listening place).
  if (!opened.has(tab)) setOpened(new Set([...opened, tab]));

  const panel = (id: LessonTab) => {
    if (id === 'quiz') {
      return (
        data && (
          <QuizPanel quiz={data} version={quiz.dataUpdatedAt} active={tab === id} onReload={reloadQuiz} />
        )
      );
    }
    if (id === 'dictation') {
      return capable ? (
        <DictationPanel embedded={data !== null} active={tab === id} />
      ) : (
        <DesktopOnly heading="h2" />
      );
    }
    if (!capable) {
      return <DesktopOnly heading="h2" title="Hãy dùng máy tính để luyện shadowing" text={null} />;
    }
    return data && <ShadowingPanel lesson={data.lesson} active={tab === id} />;
  };

  // One tree with and without tabs, so that tabs that come late do not rebuild dictation.
  return (
    <div className={data ? styles.page : undefined}>
      {data && (
        <LessonHeader
          data={data}
          estimate={lesson.data ? toLessonData(lesson.data, videoId).levelEstimate : null}
        />
      )}
      {data && (
        <LessonTabs
          tabs={tabs}
          selected={tab}
          onSelect={(next) => {
            setParams(
              (current) => {
                current.set('tab', next);
                return current;
              },
              // `state` keeps the list the lesson was opened from.
              { replace: true, state: location.state as unknown },
            );
          }}
        />
      )}
      {LESSON_TAB_IDS.map((id) => (
        <div
          key={id}
          role={data ? 'tabpanel' : undefined}
          id={data ? lessonPanelId(id) : undefined}
          aria-labelledby={data ? lessonTabId(id) : undefined}
          hidden={tab !== id}
        >
          {opened.has(id) && panel(id)}
        </div>
      ))}
    </div>
  );
}

interface LessonHeaderProps {
  data: Quiz;
  /** The estimate with its reasons, when dictation has read the lesson; else the quiz read's level. */
  estimate: ReturnType<typeof toLessonData>['levelEstimate'];
}

function LessonHeader({ data, estimate }: LessonHeaderProps) {
  // Back to the library category the lesson was opened from, else to "File của tôi".
  const backTo = (useLocation().state as Partial<LessonFrom> | null)?.from ?? '/videos';
  const { title, level, levelIsEstimate } = data.lesson;
  return (
    <header className={styles.header}>
      <div className={styles.titleBlock}>
        <h1>{title ?? 'Bài học'}</h1>
        {level &&
          // An AI estimate is always shown as one (spec 004 FR-043).
          (levelIsEstimate ? (
            <LevelEstimatePanel estimate={estimate?.level === level ? estimate : { level }} />
          ) : (
            <span className={styles.levelBadge}>Trình độ {level}</span>
          ))}
      </div>
      <Link to={backTo} className={styles.back}>
        ← Danh sách bài
      </Link>
    </header>
  );
}

function QuizReadError({ onRetry }: { onRetry(): void }) {
  return (
    <section>
      <p role="alert" className="alert-error">
        Không tải được bài học.
      </p>
      <p>
        <Link to="/videos">Về danh sách video</Link>
        {' · '}
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Thử lại
        </button>
      </p>
    </section>
  );
}
