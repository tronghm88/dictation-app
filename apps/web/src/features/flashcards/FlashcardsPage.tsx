import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Card } from '../../api';
import { useActiveTime } from '../../app/activity/useActiveTime';
import { useApi } from '../../app/auth/AuthContext';
import { dueCardsQueryKey, notebookQueryKey } from '../notebook/notebookQuery';
import styles from './flashcards.module.css';

/** Keys that answer a flipped card (desktop only; buttons do the same on touch). */
const FORGET_KEYS = new Set(['1', 'ArrowLeft']);
const REMEMBER_KEYS = new Set(['2', 'ArrowRight']);

const isControl = (target: EventTarget | null) =>
  target instanceof Element && target.closest('button, a, input, textarea, select') !== null;

/** Touch-friendly flashcard review (US4, T102): front = text, back = meanings + source sentence. */
export function FlashcardsPage() {
  const api = useApi();
  const due = useQuery({
    queryKey: dueCardsQueryKey,
    queryFn: () => api.get('/cards/due'),
    // One review session works on the list loaded at its start.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  /** Bumped by "check again": a new session starts with a fresh list. */
  const [session, setSession] = useState(0);

  if (due.isPending) {
    return (
      <p role="status" className="page-status">
        Đang tải thẻ đến hạn…
      </p>
    );
  }
  if (due.isError) {
    return (
      <section className={styles.page}>
        <h1>Thẻ ghi nhớ</h1>
        <p role="alert" className="alert-error">
          Không tải được thẻ.{' '}
          <button type="button" className="btn btn-secondary" onClick={() => void due.refetch()}>
            Thử lại
          </button>
        </p>
      </section>
    );
  }
  return (
    <Review
      key={session}
      cards={due.data}
      onAgain={() => {
        void due.refetch().then(() => setSession((s) => s + 1));
      }}
    />
  );
}

function Review({ cards, onAgain }: { cards: readonly Card[]; onAgain(): void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [tally, setTally] = useState({ remembered: 0, forgot: 0 });
  const flipRef = useRef<HTMLButtonElement>(null);
  const rememberRef = useRef<HTMLButtonElement>(null);
  const card = cards[index];
  // No card left: the summary is not review time (FR-071).
  useActiveTime('flashcards', { enabled: card !== undefined });

  const review = useMutation({
    mutationFn: (remembered: boolean) => {
      if (!card) throw new Error('No card');
      return api.post('/reviews', { body: { cardId: card.id, remembered } });
    },
    onSuccess: (_updated, remembered) => {
      setTally((t) => (remembered ? { ...t, remembered: t.remembered + 1 } : { ...t, forgot: t.forgot + 1 }));
      setFlipped(false);
      setIndex((i) => i + 1);
      void queryClient.invalidateQueries({ queryKey: notebookQueryKey });
    },
  });

  const answer = (remembered: boolean) => {
    if (!flipped || review.isPending) return;
    review.mutate(remembered);
  };

  // Focus follows the task: "Lật thẻ" on the front, "Nhớ" on the back.
  useEffect(() => {
    if (flipped) rememberRef.current?.focus();
    else flipRef.current?.focus();
  }, [flipped, index]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!card || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!flipped && (e.key === ' ' || e.key === 'Enter') && !isControl(e.target)) {
      e.preventDefault();
      setFlipped(true);
    } else if (flipped && FORGET_KEYS.has(e.key)) {
      e.preventDefault();
      answer(false);
    } else if (flipped && REMEMBER_KEYS.has(e.key)) {
      e.preventDefault();
      answer(true);
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);

  if (cards.length === 0) {
    return (
      <section className={styles.page}>
        <h1>Thẻ ghi nhớ</h1>
        <p className={styles.empty}>Không có thẻ nào đến hạn ôn. Hãy quay lại sau nhé!</p>
        <Link to="/notebook" className="btn btn-secondary">
          Xem sổ từ vựng
        </Link>
      </section>
    );
  }

  if (!card) {
    return (
      <section className={styles.page}>
        <h1>Thẻ ghi nhớ</h1>
        <p role="status" className="alert-success">
          Bạn đã ôn xong {cards.length} thẻ: nhớ {tally.remembered}, quên {tally.forgot}.
        </p>
        <div className={styles.endActions}>
          <button type="button" className="btn" onClick={onAgain}>
            Kiểm tra thẻ đến hạn
          </button>
          <Link to="/notebook" className="btn btn-secondary">
            Xem sổ từ vựng
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.page} aria-labelledby="flashcards-title">
      <header className={styles.header}>
        <h1 id="flashcards-title">Thẻ ghi nhớ</h1>
        <span className={styles.progress} aria-label={`Thẻ ${index + 1} trên ${cards.length}`}>
          {index + 1}/{cards.length}
        </span>
      </header>
      <progress className={styles.bar} max={cards.length} value={index} aria-hidden="true" />

      <div
        className={`${styles.card} ${flipped ? styles.back : ''}`}
        data-testid="flashcard"
        onClick={() => setFlipped(true)}
      >
        <p className={styles.box}>Hộp {card.box}/5</p>
        <p className={styles.front} lang="en">
          {card.front}
        </p>
        {flipped && (
          <div className={styles.answer} data-testid="flashcard-back">
            {card.meaningEn || card.meaningVi ? (
              <>
                {card.meaningEn && (
                  <p className={styles.meaning} lang="en">
                    {card.meaningEn}
                  </p>
                )}
                {card.meaningVi && <p className={styles.meaning}>{card.meaningVi}</p>}
              </>
            ) : (
              <p className="hint">Cụm tự thêm, chưa có nghĩa.</p>
            )}
            <p className={styles.sentenceLabel}>Câu gốc</p>
            <blockquote className={styles.sentence} lang="en">
              {card.sentenceText}
            </blockquote>
          </div>
        )}
      </div>

      {review.isError && (
        <p role="alert" className="alert-error">
          Không lưu được câu trả lời. Hãy thử lại.
        </p>
      )}

      <div className={styles.buttons}>
        {flipped ? (
          <>
            <button
              type="button"
              className={`${styles.big} ${styles.forget}`}
              aria-keyshortcuts="1 ArrowLeft"
              disabled={review.isPending}
              onClick={() => answer(false)}
            >
              Quên
            </button>
            <button
              type="button"
              ref={rememberRef}
              className={`${styles.big} ${styles.remember}`}
              aria-keyshortcuts="2 ArrowRight"
              disabled={review.isPending}
              onClick={() => answer(true)}
            >
              Nhớ
            </button>
          </>
        ) : (
          <button
            type="button"
            ref={flipRef}
            className={`${styles.big} ${styles.flip}`}
            aria-keyshortcuts="Space"
            onClick={() => setFlipped(true)}
          >
            Lật thẻ
          </button>
        )}
      </div>
      <p className={`hint ${styles.keys}`}>Phím tắt: Space lật thẻ · 1 hoặc ← Quên · 2 hoặc → Nhớ</p>
    </section>
  );
}
