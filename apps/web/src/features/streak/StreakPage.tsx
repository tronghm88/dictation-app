import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Streak } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { Heatmap } from './Heatmap';
import { streakQueryKey } from './streakQuery';
import { todayText } from './todayText';
import styles from './streak.module.css';

/** Whether today counts already, and what is missing (the numbers come from the api). */
function Today({ streak }: { streak: Streak }) {
  const { todayQualified, todayActiveMinutes, minActiveMinutes } = streak;
  if (todayQualified) {
    return (
      <p className="alert-success" data-testid="streak-today">
        ✓ {todayText(streak)}
      </p>
    );
  }
  return (
    <div className={styles.today} data-testid="streak-today">
      <p>{todayText(streak)}</p>
      <div className={styles.todayProgress}>
        <progress max={minActiveMinutes} value={todayActiveMinutes} aria-label="Thời gian học hôm nay" />
        <span>
          {todayActiveMinutes}/{minActiveMinutes} phút
        </span>
      </div>
    </div>
  );
}

function Content({ streak }: { streak: Streak }) {
  return (
    <>
      <dl className={styles.tiles}>
        <div className={styles.tile}>
          <dt>Ngày đã học</dt>
          <dd data-testid="day-count">
            <strong>{streak.dayCount}</strong> ngày
          </dd>
        </div>
        <div className={styles.tile}>
          <dt>Lửa</dt>
          <dd data-testid="fire">
            <strong>{streak.fire}</strong>/100
          </dd>
        </div>
      </dl>
      <Today streak={streak} />
      {streak.heatmap.length === 0 && streak.dayCount === 0 ? (
        <div className={styles.panel}>
          <p>
            Chưa có ngày học nào. Một ngày được tính khi bạn học đủ {streak.minActiveMinutes} phút hoặc hoàn thành{' '}
            {streak.minLessons} bài.
          </p>
          <Link to="/videos" className="btn">
            Chọn bài để học
          </Link>
        </div>
      ) : (
        <section className={styles.panel} aria-labelledby="heatmap-title">
          <h2 id="heatmap-title">Một năm qua</h2>
          <Heatmap today={streak.today} days={streak.heatmap} />
        </section>
      )}
    </>
  );
}

/** Study days, the fire and the calendar (spec 010 FR-022); computer and phone. */
export function StreakPage() {
  const api = useApi();
  // Practice on another page changes the numbers: always load them again.
  const streak = useQuery({ queryKey: streakQueryKey, queryFn: () => api.get('/streak'), staleTime: 0 });

  return (
    <section className={styles.page}>
      <h1>Ngày học</h1>
      {streak.isPending && (
        <p role="status" className="page-status">
          Đang tải ngày học…
        </p>
      )}
      {streak.isError && (
        <p role="alert" className="alert-error">
          Không tải được ngày học.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void streak.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {streak.data && <Content streak={streak.data} />}
    </section>
  );
}
