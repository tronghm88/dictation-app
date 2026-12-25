import { useQuery } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import { formatDayTime } from './importsApi';
import type { AdminJob } from './jobsApi';
import { JOB_TYPE_LABEL, jobsApi, jobsQueryKey } from './jobsApi';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './JobsPage.module.css';

/** The queue is read again every 30 seconds while the page is open. */
const REFRESH_MS = 30_000;

/** Lesson or import name; a learner's job shows no title (Constitution III). */
function JobName({ job }: { job: AdminJob }) {
  const name =
    job.owner === 'learner' ? (
      <span className={ui.muted}>Bài của người dùng</span>
    ) : job.title ? (
      job.title
    ) : (
      <span className={ui.muted}>(chưa có tiêu đề)</span>
    );
  return (
    <>
      {name}
      {job.playlist && (
        <>
          {' '}
          <span className={`${ui.badge} ${ui['tone-info']}`}>Video playlist</span>
        </>
      )}
    </>
  );
}

function ProcessingTable({ jobs }: { jobs: AdminJob[] }) {
  return (
    <div className={ui.tableWrap}>
      <table className={ui.table} aria-label="Đang xử lý">
        <thead>
          <tr>
            <th scope="col">Loại</th>
            <th scope="col">Bài</th>
            <th scope="col">Bước</th>
            <th scope="col">Máy worker</th>
            <th scope="col">Bắt đầu</th>
            <th scope="col" className={styles.numCell}>
              Lần thử
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id}>
              <td className={styles.nowrapCell}>{JOB_TYPE_LABEL[job.type]}</td>
              <td className={styles.nameCell}>
                <JobName job={job} />
              </td>
              <td className={ui.mono}>{job.stage ?? '—'}</td>
              <td>{job.deviceName ?? '—'}</td>
              <td className={`${ui.mono} ${styles.dateCell}`}>{job.lockedAt ? formatDayTime(job.lockedAt) : '—'}</td>
              <td className={`${ui.num} ${styles.numCell}`}>{job.attempts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QueuedTable({ jobs }: { jobs: AdminJob[] }) {
  return (
    <div className={ui.tableWrap}>
      <table className={ui.table} aria-label="Đang chờ">
        <thead>
          <tr>
            <th scope="col" className={styles.numCell}>
              #
            </th>
            <th scope="col">Loại</th>
            <th scope="col">Bài</th>
            <th scope="col">Tạo lúc</th>
            <th scope="col" className={styles.numCell}>
              Lần thử
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job, i) => (
            <tr key={job.id}>
              <td className={`${ui.num} ${styles.numCell}`}>{i + 1}</td>
              <td className={styles.nowrapCell}>{JOB_TYPE_LABEL[job.type]}</td>
              <td className={styles.nameCell}>
                <JobName job={job} />
              </td>
              <td className={`${ui.mono} ${styles.dateCell}`}>{formatDayTime(job.createdAt)}</td>
              <td className={`${ui.num} ${styles.numCell}`}>{job.attempts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The worker job queue, read-only (fast change 20261225-073446): jobs being processed, then the
 * queued jobs in the order the worker gets them, and today's claimed jobs against the daily cap.
 */
export function JobsPage() {
  const { client } = useAdminAuth();
  const queue = useQuery({
    queryKey: jobsQueryKey,
    queryFn: () => jobsApi(client).queue(),
    refetchInterval: REFRESH_MS,
  });
  const data = queue.data;
  const empty = data && data.processing.length === 0 && data.queued.length === 0;

  return (
    <>
      <PageHeader
        title="Hàng đợi xử lý"
        description={
          data ? (
            <>
              <span>
                {data.today.cap === null
                  ? `Hôm nay: ${data.today.claimed} job (không giới hạn)`
                  : `Hôm nay: ${data.today.claimed} / ${data.today.cap} job`}
              </span>
              <span className={ui.muted}> · Tự cập nhật mỗi 30 giây.</span>
            </>
          ) : undefined
        }
      />
      {queue.isPending && (
        <p role="status" className="page-status" aria-busy="true">
          Đang tải…
        </p>
      )}
      {queue.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được hàng đợi. Hãy thử lại.
        </p>
      )}
      {empty && (
        <section className={ui.card}>
          <p className={ui.empty}>Không có job nào đang chạy hoặc đang chờ.</p>
        </section>
      )}
      {data && !empty && (
        <div className={styles.sections}>
          <section className={ui.card} aria-labelledby="jobs-processing-title">
            <div className={ui.cardHeader}>
              <h2 id="jobs-processing-title">Đang xử lý</h2>
            </div>
            {data.processing.length === 0 ? (
              <p className={ui.empty}>Không có job nào đang xử lý.</p>
            ) : (
              <ProcessingTable jobs={data.processing} />
            )}
          </section>
          <section className={ui.card} aria-labelledby="jobs-queued-title">
            <div className={ui.cardHeader}>
              <h2 id="jobs-queued-title">{`${data.queuedTotal} job đang chờ`}</h2>
            </div>
            {data.queuedTotal > data.queued.length && (
              <p className={`hint ${styles.note}`}>{`Chỉ hiện ${data.queued.length} job đầu tiên.`}</p>
            )}
            {data.queued.length === 0 ? (
              <p className={ui.empty}>Không có job nào đang chờ.</p>
            ) : (
              <QueuedTable jobs={data.queued} />
            )}
          </section>
        </div>
      )}
    </>
  );
}
