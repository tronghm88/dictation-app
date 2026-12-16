import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { buildCalendar, dayLabel, formatDate } from './heatmapModel';
import type { DayLevel, HeatmapDay } from './heatmapModel';
import styles from './streak.module.css';

const LEGEND: readonly { level: DayLevel; label: string }[] = [
  { level: 'none', label: 'Không học' },
  { level: 'some', label: 'Có học, chưa đủ' },
  { level: 'study', label: 'Ngày học' },
];

/** Every second row has a name; all seven would not fit next to the small cells. */
const ROW_NAMES = ['T2', '', 'T4', '', 'T6', '', 'CN'];

/**
 * Calendar heatmap of the last year (FR-074): one column per week, Monday first. The three kinds
 * of day differ in shape too, not only in colour; the line below and the table have the numbers.
 */
export function Heatmap({ today, days }: { today: string; days: readonly HeatmapDay[] }) {
  const { weeks, months } = useMemo(() => buildCalendar(today, days), [today, days]);
  const cells = useMemo(() => new Map(weeks.flat().flatMap((c) => (c ? [[c.date, c] as const] : []))), [weeks]);
  const [picked, setPicked] = useState(today);
  const shown = cells.get(picked) ?? cells.get(today);
  const scrollRef = useRef<HTMLDivElement>(null);

  // On a narrow screen the calendar scrolls: start at the newest weeks.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const pick = (e: SyntheticEvent) => {
    const date = e.target instanceof Element ? e.target.closest('[data-date]')?.getAttribute('data-date') : null;
    if (date) setPicked(date);
  };

  const studyDays = days.filter((d) => d.qualified).length;
  const summary = `Lịch học một năm đến ${formatDate(today)}: ${studyDays} ngày học, ${days.length - studyDays} ngày có học nhưng chưa đủ.`;

  return (
    <>
      <div className={styles.scroll} ref={scrollRef} tabIndex={0} role="group" aria-label="Lịch học, cuộn ngang được">
        <div className={styles.calendar} role="img" aria-label={summary} onPointerOver={pick} onClick={pick}>
          {months.map((m) => (
            <span key={m.label} className={styles.month} style={{ gridColumn: `${m.week + 2} / span 4` }}>
              {m.label}
            </span>
          ))}
          <span className={styles.rowNames}>
            {ROW_NAMES.map((name, row) => (
              <span key={row}>{name}</span>
            ))}
          </span>
          {weeks.map((week, column) =>
            week.map((cell, row) =>
              cell ? (
                <span
                  key={cell.date}
                  className={`${styles.cell} ${cell.date === shown?.date ? styles.picked : ''}`}
                  style={{ gridColumn: column + 2, gridRow: row + 2 }}
                  data-date={cell.date}
                  data-level={cell.level}
                />
              ) : null,
            ),
          )}
        </div>
      </div>
      <p className={styles.day} data-testid="streak-day">
        {shown && dayLabel(shown)}
      </p>
      <ul className={styles.legend} aria-label="Chú thích">
        {LEGEND.map(({ level, label }) => (
          <li key={level}>
            <span className={styles.cell} data-level={level} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      <details className={styles.details}>
        <summary>Xem dạng bảng</summary>
        <div className={styles.tableBox} tabIndex={0} role="group" aria-label="Bảng các ngày có học">
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Ngày</th>
                <th scope="col">Kết quả</th>
                <th scope="col">Phút</th>
                <th scope="col">Câu</th>
                <th scope="col">Bài hoàn thành</th>
                <th scope="col">Thẻ</th>
              </tr>
            </thead>
            <tbody>
              {days.toReversed().map((d) => (
                <tr key={d.date}>
                  <th scope="row">{formatDate(d.date)}</th>
                  <td>{d.qualified ? 'Ngày học' : 'Chưa đủ'}</td>
                  <td>{d.activeMinutes}</td>
                  <td>{d.sentencesDone}</td>
                  <td>{d.lessonsCompleted}</td>
                  <td>{d.cardsReviewed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
