import { useQuery } from '@tanstack/react-query';
import type { HomeWeek } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { formatPercent } from '../stats/format';
import { alwaysFresh, homeWeekQueryKey } from './homeQuery';
import { QueryError } from './QueryBlock';
import styles from './home.module.css';

type Week = HomeWeek['thisWeek'];

const NUMBERS: ReadonlyArray<{ label: string; value: (w: Week) => string }> = [
  { label: 'Câu đã làm', value: (w) => String(w.sentencesDone) },
  { label: 'Độ chính xác lần đầu', value: (w) => (w.accuracy === null ? '—' : formatPercent(w.accuracy)) },
  { label: 'Thẻ đã ôn', value: (w) => String(w.cardsReviewed) },
];

const isEmpty = (w: Week) => w.sentencesDone === 0 && w.accuracy === null && w.cardsReviewed === 0;

/**
 * This week against the same days of last week (spec 010 US6); computer only. A lower number is
 * shown like any other (FR-028).
 */
export function WeeklyNumbers() {
  const api = useApi();
  const week = useQuery({ queryKey: homeWeekQueryKey, queryFn: () => api.get('/home/week'), ...alwaysFresh });

  if (week.isError) return <QueryError text="Không tải được số liệu tuần này." onRetry={() => void week.refetch()} />;
  if (!week.data || (isEmpty(week.data.thisWeek) && isEmpty(week.data.lastWeek))) return null;
  const { thisWeek, lastWeek } = week.data;

  return (
    <section className={styles.weekly} aria-label="Tuần này so với tuần trước">
      <ul>
        {NUMBERS.map(({ label, value }) => (
          <li key={label}>
            <span className={styles.muted}>{label}</span>
            <strong>{value(thisWeek)}</strong>
            <span className={styles.muted}>tuần trước: {value(lastWeek)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
