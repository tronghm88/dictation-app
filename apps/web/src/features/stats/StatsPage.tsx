import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Stats } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { formatLocalDay, formatNumber, formatPercent } from './format';
import { WeekColumns } from './WeekColumns';
import styles from './stats.module.css';

type ErrorType = Stats['errorTypeShares'][number]['errorType'];

const ERROR_LABELS: Record<ErrorType, string> = {
  missing: 'Thiếu từ',
  extra: 'Thừa từ',
  wrong_word: 'Sai từ',
  missing_function_word: 'Thiếu từ chức năng (a, the, to…)',
  inflection: 'Sai đuôi từ (-s, -ed, -ing)',
  word_boundary: 'Dính hoặc tách từ sai',
  spelling: 'Sai chính tả',
};

/** Even numbers, so the middle of the scale is a whole number of sentences. */
function scaleTop(highest: number): number {
  if (highest <= 10) return 10;
  const unit = 10 ** Math.floor(Math.log10(highest));
  return ([1, 2, 4, 6, 8, 10].find((n) => n * unit >= highest) ?? 10) * unit;
}

function Totals({ stats }: { stats: Stats }) {
  const tiles = [
    { label: 'Số câu đã làm', value: formatNumber(stats.sentences) },
    { label: 'Điểm trung bình (trên 100)', value: stats.avgScore === null ? '—' : formatNumber(stats.avgScore) },
    {
      label: 'Độ chính xác lần kiểm tra đầu',
      value: stats.avgFirstSubmitAccuracy === null ? '—' : formatPercent(stats.avgFirstSubmitAccuracy),
    },
  ];
  return (
    <div role="group" aria-label="Tổng quan">
      <dl className={styles.totals}>
        {tiles.map((t) => (
          <div key={t.label} className={styles.tile}>
            <dt>{t.label}</dt>
            <dd>{t.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ErrorShares({ shares, missing }: { shares: Stats['errorTypeShares']; missing: number }) {
  return (
    <section className={styles.panel}>
      <h2 id="error-shares">Tỉ lệ các loại lỗi</h2>
      {shares.length === 0 ? (
        missing === 0 && <p className="hint">Không có lỗi nào trong thời gian này.</p>
      ) : (
        <ul className={styles.shares} aria-labelledby="error-shares">
          {shares.map(({ errorType, count, share }) => (
            <li key={errorType}>
              <span>
                {ERROR_LABELS[errorType]} <span className={styles.muted}>· {formatNumber(count)} lỗi</span>
              </span>
              {/* name, count and share are text: the bar only repeats the share */}
              <span className={styles.shareRow}>
                <span className={styles.track} aria-hidden="true">
                  <span className={styles.bar} style={{ width: `${share * 100}%` }} />
                </span>
                <span className={styles.shareValue}>{formatPercent(share)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {missing > 0 && (
        <p className="hint">
          {formatNumber(missing)} câu có lỗi nhưng không có chi tiết loại lỗi, ví dụ các câu bạn luyện trước khi có tính
          năng này.
        </p>
      )}
    </section>
  );
}

function WeeklyTrend({ weeks }: { weeks: Stats['weeklyTrend'] }) {
  return (
    <section className={styles.panel}>
      <h2>Tiến bộ theo tuần</h2>
      <div className={styles.charts}>
        <WeekColumns
          title="Độ chính xác lần kiểm tra đầu theo tuần"
          weeks={weeks.map((w) => ({ weekStart: w.weekStart, value: w.avgFirstSubmitAccuracy }))}
          max={1}
          format={formatPercent}
        />
        <WeekColumns
          title="Số câu đã làm theo tuần"
          weeks={weeks.map((w) => ({ weekStart: w.weekStart, value: w.sentences }))}
          max={scaleTop(Math.max(0, ...weeks.map((w) => w.sentences)))}
          format={formatNumber}
        />
      </div>
      <details className={styles.details}>
        <summary>Xem bảng số liệu</summary>
        <table className={styles.table} aria-label="Số liệu theo tuần">
          <thead>
            <tr>
              <th scope="col">Tuần từ</th>
              <th scope="col">Số câu</th>
              <th scope="col">Độ chính xác lần đầu</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.weekStart}>
                <th scope="row">{formatLocalDay(w.weekStart)}</th>
                <td>{formatNumber(w.sentences)}</td>
                <td>{w.avgFirstSubmitAccuracy === null ? '—' : formatPercent(w.avgFirstSubmitAccuracy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function HardestSentences({ sentences }: { sentences: Stats['hardestSentences'] }) {
  return (
    <section className={styles.panel}>
      <h2 id="hardest">Các câu khó nhất</h2>
      {sentences.length === 0 ? (
        <p className="hint">Chưa có câu nào bị trừ điểm.</p>
      ) : (
        <ol className={styles.sentences} aria-labelledby="hardest">
          {sentences.map((s) => (
            <li key={s.segmentId}>
              <p lang="en" className={styles.sentence}>
                {s.text}
              </p>
              <p className={styles.facts}>
                <span>Điểm trung bình {formatNumber(s.avgScore)}</span>
                <span>{formatNumber(s.attempts)} lần làm</span>
                <span>Tốc độ nói {formatNumber(s.speechRate)} từ/giây</span>
                <Link to={`/videos/${s.videoId}`}>
                  {s.videoTitle || 'Video'}, câu {s.idx + 1}
                </Link>
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Statistics (US5, T108): totals, error types, weekly trend and hardest sentences. */
export function StatsPage() {
  const api = useApi();
  // always fresh: the learner often comes here straight after practice
  const query = useQuery({ queryKey: ['stats'], queryFn: () => api.get('/stats'), staleTime: 0 });
  const stats = query.data;

  return (
    <section className={styles.page}>
      <h1>Thống kê</h1>
      {query.isPending && (
        <p role="status" className="page-status">
          Đang tải thống kê…
        </p>
      )}
      {query.isError && (
        <p role="alert" className="alert-error">
          Không tải được thống kê.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void query.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      {stats && (
        <p className="hint">
          Từ {formatLocalDay(stats.from)} đến {formatLocalDay(stats.to)}
        </p>
      )}
      {stats?.sentences === 0 && (
        <p className={styles.empty}>
          Chưa có dữ liệu luyện tập trong thời gian này. <Link to="/videos">Chọn một bài để luyện</Link>
        </p>
      )}
      {stats && stats.sentences > 0 && (
        <>
          <Totals stats={stats} />
          <ErrorShares shares={stats.errorTypeShares} missing={stats.sentencesWithoutErrorDetails} />
          <WeeklyTrend weeks={stats.weeklyTrend} />
          <HardestSentences sentences={stats.hardestSentences} />
        </>
      )}
    </section>
  );
}
