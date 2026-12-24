import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import styles from './lesson.module.css';

/**
 * Dictation needs a keyboard and a large screen (FR-082, research R7): a viewport at least as
 * wide as the desktop layout (same 768px breakpoint as the app shell) and a fine pointer
 * (mouse or trackpad). Phones and touch-only tablets get the "use a computer" screen.
 */
export const DICTATION_MEDIA_QUERY = '(min-width: 768px) and (any-pointer: fine)';

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  const mql = window.matchMedia(DICTATION_MEDIA_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function snapshot(): boolean {
  // Without matchMedia (very old browsers) the page is shown; the lesson still works there.
  return typeof window.matchMedia === 'function' ? window.matchMedia(DICTATION_MEDIA_QUERY).matches : true;
}

export function useIsDictationCapable(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}

interface DesktopOnlyProps {
  /** Heading; the dictation text by default. */
  title?: string;
  /** Paragraph under the heading; `null` shows none. */
  text?: string | null;
  /** Where the button goes and what it says. */
  link?: { to: string; label: string };
  /** `h2` when the page already has its `h1` (the lesson page with tabs). */
  heading?: 'h1' | 'h2';
}

const DICTATION_TEXT =
  'Luyện nghe chép cần bàn phím và màn hình lớn. Hãy mở bài học này trên máy tính. Trên điện thoại bạn vẫn có thể thêm video, xem danh sách video và ôn thẻ ghi nhớ.';

/**
 * Shown instead of the lesson on phones: no player and no input (spec US2 scenario 9). The lesson
 * editor (spec 005) shows it with its own text.
 */
export function DesktopOnly({
  title = 'Hãy dùng máy tính để luyện nghe chép',
  text = DICTATION_TEXT,
  link = { to: '/videos', label: 'Về danh sách video' },
  heading: Heading = 'h1',
}: DesktopOnlyProps = {}) {
  return (
    <section className={styles.desktopOnly} aria-labelledby="desktop-only-title">
      <span className={styles.desktopIcon} aria-hidden="true">
        💻
      </span>
      <Heading id="desktop-only-title">{title}</Heading>
      {text !== null && <p>{text}</p>}
      <Link to={link.to} className="btn">
        {link.label}
      </Link>
    </section>
  );
}
