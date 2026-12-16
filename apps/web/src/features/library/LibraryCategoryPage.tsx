// One library category (fast 20261214-203557, spec 004 US6): its ready YouTube and audio lessons;
// the learner chooses one to practise.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { isApiError } from '../../api';
import type { Video } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { CATEGORY_NONE, LEVEL_NOT_SET } from '../videos/LibraryFilters';
import { formatDuration, videoTitle } from '../videos/VideoListPage';
import videoStyles from '../videos/videos.module.css';
import {
  CATEGORY_EMPTY,
  LIBRARY_CLOSED,
  UNCATEGORIZED_ID,
  libraryCategoriesQueryKey,
  libraryCategoryLessonsQueryKey,
} from './libraryQuery';
import styles from './library.module.css';

const AUDIO_PLACEHOLDER_SRC = '/audio-placeholder.svg';

/** Length · level (or "Chưa có trình độ") · tags. */
function lessonMeta(v: Video): string {
  return [formatDuration(v.durationS), v.level ?? LEVEL_NOT_SET, ...(v.tags ?? [])].filter(Boolean).join(' · ');
}

function LessonRow({ video }: { video: Video }) {
  const title = videoTitle(video);
  const isAudio = video.source === 'audio';
  return (
    <li className={videoStyles.item}>
      {isAudio && <img src={AUDIO_PLACEHOLDER_SRC} alt="" className={videoStyles.thumb} />}
      <div className={videoStyles.info}>
        <span className={videoStyles.title}>{title}</span>
        <span className="hint">{lessonMeta(video)}</span>
      </div>
      <div className={videoStyles.side}>
        <span className={`${videoStyles.badge} ${isAudio ? videoStyles.audio : videoStyles.origin}`}>
          {isAudio ? 'Audio' : 'Video'}
        </span>
        <Link to={`/videos/${video.id}`} className={`btn ${videoStyles.open}`} aria-label={`Mở bài học: ${title}`}>
          Mở bài học
        </Link>
      </div>
    </li>
  );
}

/** `/library/:categoryId` (`none` = "Chưa phân loại"). */
export function LibraryCategoryPage() {
  const api = useApi();
  const { categoryId = UNCATEGORIZED_ID } = useParams();
  const categories = useQuery({
    queryKey: libraryCategoriesQueryKey,
    queryFn: () => api.get('/library/categories'),
  });
  const lessons = useQuery({
    queryKey: libraryCategoryLessonsQueryKey(categoryId),
    queryFn: () => api.get('/videos', { query: { origin: 'library', categoryId } }),
  });

  const name =
    categoryId === UNCATEGORIZED_ID
      ? CATEGORY_NONE
      : (categories.data?.categories.find((c) => c.id === categoryId)?.name ?? 'Chủ đề');
  const closed =
    (categories.isError && isApiError(categories.error) && categories.error.status === 404) ||
    (lessons.isError && isApiError(lessons.error) && lessons.error.status === 404);
  // Only library lessons, in case the api also returns own ones.
  const items = (lessons.data ?? []).filter((v) => v.origin === 'library' && v.status === 'ready');

  return (
    <section className={styles.page}>
      <Link to="/library" className={styles.back}>
        ← Thư viện
      </Link>
      <h1>{name}</h1>
      {lessons.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {closed && <p className="hint">{LIBRARY_CLOSED}</p>}
      {!closed && lessons.isError && (
        <p role="alert" className="alert-error">
          Không tải được danh sách bài. Hãy thử lại.
        </p>
      )}
      {!closed && lessons.isSuccess && items.length === 0 && <p className="hint">{CATEGORY_EMPTY}</p>}
      {items.length > 0 && (
        <ul className={videoStyles.list} aria-label="Bài học">
          {items.map((v) => (
            <LessonRow key={v.id} video={v} />
          ))}
        </ul>
      )}
    </section>
  );
}
