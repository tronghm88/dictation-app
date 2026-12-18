// Learner library (fast 20261214-203557, spec 004 US6): browse the categories, then open one.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { isApiError } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { CATEGORY_NONE } from '../videos/LibraryFilters';
import {
  LIBRARY_CLOSED,
  LIBRARY_EMPTY,
  UNCATEGORIZED_ID,
  lessonCountText,
  libraryCategoriesQueryKey,
} from './libraryQuery';
import listening from '../listening/listening.module.css';
import styles from './library.module.css';

interface Card {
  id: string;
  name: string;
  count: number;
}

/** "Thư viện" tab: the categories with ready lessons, in the admin's order, then "Chưa phân loại". */
export function LibraryPage() {
  const api = useApi();
  const categories = useQuery({
    queryKey: libraryCategoriesQueryKey,
    queryFn: () => api.get('/library/categories'),
  });

  const cards: Card[] = categories.data
    ? [
        ...categories.data.categories.map((c) => ({ id: c.id, name: c.name, count: c.lessonCount })),
        ...(categories.data.uncategorizedCount > 0
          ? [{ id: UNCATEGORIZED_ID, name: CATEGORY_NONE, count: categories.data.uncategorizedCount }]
          : []),
      ]
    : [];

  return (
    <section aria-label="Thư viện">
      {categories.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {categories.isError &&
        (isApiError(categories.error) && categories.error.status === 404 ? (
          <p className="hint">{LIBRARY_CLOSED}</p>
        ) : (
          <p role="alert" className="alert-error">
            Không tải được thư viện. Hãy thử lại.
          </p>
        ))}
      {categories.isSuccess && cards.length === 0 && <p className="hint">{LIBRARY_EMPTY}</p>}
      {cards.length > 0 && (
        <ul className={listening.grid} aria-label="Chủ đề">
          {cards.map((card) => (
            <li key={card.id}>
              <Link to={`/library/${card.id}`} className={styles.card}>
                <span className={styles.cardName}>{card.name}</span>
                <span className="hint">{lessonCountText(card.count)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
