import { Link } from 'react-router';
import styles from './home.module.css';

/** The cards due now (spec 010 FR-010); nothing when none are due. */
export function CardsBlock({ due, onOpen }: { due: number; onOpen(): void }) {
  if (due === 0) return null;
  return (
    <section className={styles.card} aria-label="Thẻ đến hạn">
      <p>
        <strong>{due}</strong> thẻ cần ôn
      </p>
      <Link className={`btn btn-secondary ${styles.action}`} to="/flashcards" onClick={onOpen}>
        Ôn thẻ
      </Link>
    </section>
  );
}
