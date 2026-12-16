import { formatShortDay } from './format';
import styles from './stats.module.css';

export interface WeekValue {
  weekStart: string;
  /** null = no data in this week. */
  value: number | null;
}

interface WeekColumnsProps {
  title: string;
  weeks: WeekValue[];
  /** Top of the scale; the columns always start at 0. */
  max: number;
  format: (value: number) => string;
}

/** At most this many week labels under the columns, so they do not touch on a phone. */
const MAX_LABELS = 5;

function summary({ title, weeks, format }: WeekColumnsProps): string {
  const known = weeks.flatMap((w) => (w.value === null ? [] : [{ weekStart: w.weekStart, value: w.value }]));
  const last = known.at(-1);
  if (!last) return `${title}. Chưa có số liệu.`;
  const best = Math.max(...known.map((w) => w.value));
  return `${title}. Gần nhất: ${format(last.value)} (tuần từ ${formatShortDay(last.weekStart)}). Cao nhất: ${format(best)}.`;
}

/**
 * One column per week in plain HTML. It is one image with a text summary for screen readers; every
 * number is also in the table below the charts, so the hover text is never the only way to read it.
 */
export function WeekColumns(props: WeekColumnsProps) {
  const { title, weeks, max, format } = props;
  const step = Math.ceil(weeks.length / MAX_LABELS);
  return (
    <figure className={styles.chart}>
      <figcaption className={styles.chartTitle}>{title}</figcaption>
      <div role="img" aria-label={summary(props)} className={styles.plot}>
        <div className={styles.axis}>
          {[max, max / 2, 0].map((tick) => (
            <span key={tick}>{format(tick)}</span>
          ))}
        </div>
        <div className={styles.columns}>
          {weeks.map(({ weekStart, value }, i) => (
            <div key={weekStart} className={styles.slot}>
              <div className={styles.column} style={{ height: `${((value ?? 0) / max) * 100}%` }} />
              {/* counted from the newest week, which always has a label */}
              {(weeks.length - 1 - i) % step === 0 && <span className={styles.weekLabel}>{formatShortDay(weekStart)}</span>}
              <span className={styles.tooltip}>
                <strong>{value === null ? 'Không có số liệu' : format(value)}</strong> Tuần từ {formatShortDay(weekStart)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
