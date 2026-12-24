// The box of the lesson player, shared by dictation and the listening quiz. YouTube terms forbid
// overlays in front of the player (spec 007 research R6): the quiz puts nothing over a YouTube
// video; dictation still passes its caption cover (spec 001 H-10).
import type { PlayerStatus } from '../../player/usePlayer';
import styles from './lesson.module.css';

/** Shared placeholder image of audio lessons (spec 002 FR-021, FR-022). */
export const AUDIO_PLACEHOLDER_SRC = '/audio-placeholder.svg';

/** Player messages per lesson source (spec 002 T051). */
const PLAYER_TEXT = {
  youtube: {
    loading: 'Đang tải video…',
    error: 'Không phát được video này. Video có thể đã bị xoá, để riêng tư hoặc không cho phép nhúng.',
    hidden: 'Video đang ẩn',
  },
  audio: {
    loading: 'Đang tải audio…',
    error: 'Không phát được audio của bài học này. Hãy tải lại trang hoặc thử lại sau.',
    hidden: 'Ảnh bài học đang ẩn',
  },
} as const;

interface PlayerFrameProps {
  attachHost(el: HTMLDivElement | null): void;
  status: PlayerStatus;
  isAudio: boolean;
  title: string;
  /** Text of the caption cover of a YouTube video; `null` shows no cover. */
  captionCover: string | null;
  videoHidden?: boolean;
  /** Puts "loading" and "cannot play" under the player instead of over it (the listening quiz). */
  messagesBelow?: boolean;
}

export function PlayerFrame({
  attachHost,
  status,
  isAudio,
  title,
  captionCover,
  videoHidden = false,
  messagesBelow = false,
}: PlayerFrameProps) {
  const text = PLAYER_TEXT[isAudio ? 'audio' : 'youtube'];
  const messageClass = messagesBelow ? styles.playerMessageBelow : styles.playerMessage;
  const messages = (
    <>
      {status === 'loading' && (
        <p className={messageClass} role="status">
          {text.loading}
        </p>
      )}
      {status === 'error' && (
        <p className={messageClass} role="alert">
          {text.error}
        </p>
      )}
    </>
  );
  return (
    <>
      <div className={styles.playerWrap}>
        <div className={styles.playerHost} ref={attachHost} />
        {isAudio && !videoHidden && (
          <div className={styles.audioPlaceholder} data-testid="audio-placeholder">
            <img src={AUDIO_PLACEHOLDER_SRC} alt="" className={styles.audioPlaceholderImage} />
            <p className={styles.audioPlaceholderTitle}>{title}</p>
          </div>
        )}
        {!isAudio && captionCover !== null && (
          <div className={styles.captionCover} data-testid="caption-cover" aria-hidden="true">
            {captionCover}
          </div>
        )}
        {videoHidden && <div className={styles.videoHidden}>{text.hidden}</div>}
        {!messagesBelow && messages}
      </div>
      {messagesBelow && messages}
    </>
  );
}
