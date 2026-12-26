import type { Streak } from '../../api/types';
import styles from './home.module.css';

const SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const LONG = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

/** Monday to Sunday of this week; study days are marked with a sign, not with colour alone. */
export function WeekStrip({ week }: { week: Streak['week'] }) {
  return (
    <ul className={styles.week} aria-label="Tuần này">
      {week.map((day, i) => (
        <li
          key={day.date}
          className={day.qualified ? styles.studied : undefined}
          aria-label={`${LONG[i]}: ${day.qualified ? 'ngày học' : 'chưa học'}`}
        >
          <span aria-hidden="true">{SHORT[i]}</span>
          <span aria-hidden="true">{day.qualified ? '✓' : '·'}</span>
        </li>
      ))}
    </ul>
  );
}
