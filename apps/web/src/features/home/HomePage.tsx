import { useQuery } from '@tanstack/react-query';
import { useApi } from '../../app/auth/AuthContext';
import { useIsDictationCapable } from '../lesson/DesktopOnly';
import { CardsBlock } from './CardsBlock';
import { FirePanel } from './FirePanel';
import { alwaysFresh, homeNextQueryKey } from './homeQuery';
import { ExerciseGuide, Intro } from './Intro';
import { lessonTitle } from './lessonTitle';
import { MainTask } from './MainTask';
import { MoreBlock } from './MoreBlock';
import { QueryError } from './QueryBlock';
import { useVisitEvents } from './useVisitEvents';
import { WeeklyNumbers } from './WeeklyNumbers';
import styles from './home.module.css';

/** The learner's home page (spec 010): what to do next, on computer and phone. */
export function HomePage() {
  const api = useApi();
  // false on a phone: only the quiz and the cards are suggested there (FR-013)
  const dictation = useIsDictationCapable();
  const tookExercise = useVisitEvents();
  const next = useQuery({
    queryKey: homeNextQueryKey(dictation),
    queryFn: () => api.get('/home', { query: { dictation } }),
    ...alwaysFresh,
  });

  const tasks = (
    <div className={styles.tasks}>
      {next.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {next.isError && <QueryError text="Không tải được việc cần làm." onRetry={() => void next.refetch()} />}
      {next.data && (
        <>
          <Intro newLearner={next.data.newLearner} preparing={next.data.preparing} />
          <MainTask task={next.data.main} onOpen={tookExercise} />
          {next.data.newLearner && <ExerciseGuide />}
          <CardsBlock due={next.data.cardsDue} onOpen={tookExercise} />
          {dictation && next.data.more && <MoreBlock task={next.data.more} onOpen={tookExercise} />}
          {next.data.waitingDictation && (
            <p className={styles.muted}>
              Bài nghe chép “{lessonTitle(next.data.waitingDictation)}” đang chờ bạn trên máy tính.
            </p>
          )}
        </>
      )}
    </div>
  );
  const rhythm = <FirePanel computer={dictation} newLearner={next.data?.newLearner ?? false} />;

  return (
    <section className={styles.page}>
      <h1>Trang chủ</h1>
      {/* the reading order is the visual order: tasks first on a computer, the fire first on a phone */}
      <div className={dictation ? styles.columns : styles.stacked}>
        {dictation ? (
          <>
            {tasks}
            {rhythm}
          </>
        ) : (
          <>
            {rhythm}
            {tasks}
          </>
        )}
      </div>
      {dictation && <WeeklyNumbers />}
    </section>
  );
}
