import { todayText } from '../streak/todayText';
import { DailyGoal } from './DailyGoal';
import { useStudyDays } from './homeQuery';
import { QueryError } from './QueryBlock';
import { WeekStrip } from './WeekStrip';
import styles from './home.module.css';

/** The learner's rhythm beside the tasks (spec 010 US2): fire, day count, today and this week. */
export function FirePanel({ computer, newLearner }: { computer: boolean; newLearner: boolean }) {
  const study = useStudyDays();

  return (
    <section className={styles.rhythm} aria-label="Nhịp học">
      {study.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {study.isError && <QueryError text="Không tải được ngày học." onRetry={() => void study.refetch()} />}
      {study.data && (
        <>
          <p className={`${styles.fire} ${study.data.fire === 0 ? styles.fireOut : ''}`} data-testid="fire">
            <span aria-hidden="true">🔥 </span>Lửa <strong>{study.data.fire}</strong>/100
          </p>
          <p data-testid="day-count">
            <strong>{study.data.dayCount}</strong> ngày đã học
          </p>
          <p>{newLearner ? `Học ${study.data.minActiveMinutes} phút hoặc xong một bài` : todayText(study.data)}</p>
          {computer && <WeekStrip week={study.data.week} />}
          <DailyGoal study={study.data} />
        </>
      )}
    </section>
  );
}
