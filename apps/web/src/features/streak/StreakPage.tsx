import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Streak } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { Heatmap } from './Heatmap';
import styles from './streak.module.css';

export const streakQueryKey = ['streak'] as const;

/** Whether today counts already, and what is missing (FR-070; the numbers come from the api). */
function Today({ streak }: { streak: Streak }) {
  const { todayQualified, minActiveMinutes, minLessons } = streak;
  if (todayQualified) {
    return (
      <p className="alert-success" data-testid="streak-today">
        ✓ Hôm nay đã được tính là ngày học.
      </p>
    );
  }
  const day = streak.heatmap.find((d) => d.date === streak.today);
  const minutes = day?.activeMinutes ?? 0;
  const minutesLeft = Math.max(1, minActiveMinutes - minutes);
  const lessonsLeft = Math.max(1, minLessons - (day?.lessonsCompleted ?? 0));
  return (
    <div className={styles.today} data-testid="streak-today">
      <p>
        <strong>Hôm nay chưa được tính.</strong> Học thêm {minutesLeft} phút hoặc hoàn thành thêm {lessonsLeft} bài
        mới{streak.current > 0 ? ' để giữ chuỗi ngày học' : ''}.
      </p>
      <div className={styles.todayProgress}>
        <progress max={minActiveMinutes} value={minutes} aria-label="Thời gian học hôm nay" />
        <span>
          {minutes}/{minActiveMinutes} phút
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
          <dt>Chuỗi hiện tại</dt>
          <dd data-testid="streak-current">
            <strong>{streak.current}</strong> ngày
          </dd>
        </div>
        <div className={styles.tile}>
          <dt>Chuỗi dài nhất</dt>
          <dd data-testid="streak-longest">
            <strong>{streak.longest}</strong> ngày
          </dd>
        </div>
      </dl>
      <Today streak={streak} />
      {streak.heatmap.length === 0 && streak.longest === 0 ? (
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

/** Streak and calendar heatmap (US7, T133, FR-074); desktop and phone. */
export function StreakPage() {
  const api = useApi();
  // Practice on another page changes the numbers: always load them again.
  const streak = useQuery({ queryKey: streakQueryKey, queryFn: () => api.get('/streak'), staleTime: 0 });

  return (
    <section className={styles.page}>
      <h1>Chuỗi ngày học</h1>
      {streak.isPending && (
        <p role="status" className="page-status">
          Đang tải chuỗi ngày học…
        </p>
      )}
      {streak.isError && (
        <p role="alert" className="alert-error">
          Không tải được chuỗi ngày học.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void streak.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {streak.data && <Content streak={streak.data} />}
    </section>
  );
}
