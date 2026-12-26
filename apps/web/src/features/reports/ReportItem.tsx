import { useId } from 'react';
import { Link } from 'react-router';
import type { Report } from '../../api/types';
import { formatLocalDay } from '../stats/format';
import styles from './reports.module.css';

type Section = Report['insights'][number]['section'];

const SECTIONS: ReadonlyArray<{ section: Section; title: string }> = [
  { section: 'strengths', title: 'Điểm mạnh' },
  { section: 'mistakes', title: 'Lỗi hay lặp lại' },
  { section: 'comparison', title: 'So với trước đó' },
  { section: 'recommendations', title: 'Gợi ý' },
];

function reportTitle({ scope, periodStart, periodEnd, videoId, videoTitle }: Report): string {
  if (scope === 'week') return `Báo cáo tuần ${formatLocalDay(periodStart)} – ${formatLocalDay(periodEnd)}`;
  if (scope === 'month') return `Báo cáo tháng ${formatLocalDay(periodStart).slice(3)}`;
  return `Báo cáo bài học: ${videoTitle || (videoId ? 'Video' : 'không còn xem được')}`;
}

/** What the learner can expect from the AI part (FR-069); null = nothing to say. */
function aiNote({ aiStatus, insights, provider, model }: Report): string | null {
  switch (aiStatus) {
    case 'pending':
      return 'Nhận xét của AI đang được chuẩn bị và sẽ tự hiện ở đây.';
    case 'unavailable':
      return 'Không lấy được nhận xét của AI. Các nhận xét còn lại vẫn đầy đủ.';
    case 'disabled':
      return 'Nhận xét của AI đang tắt. Các nhận xét còn lại vẫn đầy đủ.';
    // spec 013 FR-007: a limit was reached; the report is complete and no message is needed
    case 'limit':
      return null;
    case 'ready': {
      if (!insights.some((i) => i.source === 'ai')) return 'AI không có nhận xét thêm.';
      const source = [provider, model].filter(Boolean).join(', ');
      return `Có nhận xét của AI${source ? ` (${source})` : ''}.`;
    }
  }
}

/** One report: the api has already written the sentences in the learner's language (FR-066c). */
export function ReportItem({ report }: { report: Report }) {
  const id = useId();
  const { insights, practiceSentences, scope, videoId } = report;
  const note = aiNote(report);
  return (
    <article className={styles.report} aria-labelledby={id}>
      <h2 id={id}>{reportTitle(report)}</h2>
      {scope === 'lesson' && (
        <p className={styles.meta}>
          {formatLocalDay(report.periodEnd)}
          {videoId && <Link to={`/videos/${videoId}`}>Mở bài học</Link>}
        </p>
      )}
      {SECTIONS.map(({ section, title }) => {
        const own = insights.filter((i) => i.section === section);
        if (own.length === 0) return null;
        return (
          <section key={section}>
            <h3 id={`${id}-${section}`}>{title}</h3>
            <ul aria-labelledby={`${id}-${section}`}>
              {own.map((i, n) => (
                // a code may be there twice (two word pairs); the order does not change
                <li key={`${i.code}-${n}`}>
                  <span lang={report.locale}>{i.text}</span>
                  {i.source === 'ai' && <span className={styles.tag}>AI</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {practiceSentences.length > 0 && (
        <section>
          <h3 id={`${id}-sentences`}>Câu nên luyện lại</h3>
          <ul aria-labelledby={`${id}-sentences`}>
            {practiceSentences.map((s) => (
              <li key={s.segmentId}>
                <span lang="en">{s.text}</span>{' '}
                <Link to={`/videos/${s.videoId}`} className={styles.sentenceLink}>
                  Mở bài, câu {s.idx + 1}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {note && <p className={styles.aiNote}>{note}</p>}
    </article>
  );
}
