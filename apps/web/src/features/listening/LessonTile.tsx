// One lesson as a tile (fast 20261217-223000): thumbnail and name, in the library and "File của tôi".
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Video } from '../../api';
import styles from './listening.module.css';

/** Shared placeholder image of audio lessons (spec 002 FR-022, same file as the lesson page). */
const AUDIO_PLACEHOLDER_SRC = '/audio-placeholder.svg';

/** Router state of a lesson link: the page its back link returns to. */
export interface LessonFrom {
  from: string;
}

/** Title, else the YouTube id; audio lessons (no YouTube id) fall back to "Bài học" (spec 002). */
export const videoTitle = (v: Video) => v.title || v.youtubeId || (v.source === 'audio' ? 'Bài học' : 'Video');

function Thumbnail({ video }: { video: Video }) {
  const [broken, setBroken] = useState(false);
  if (video.source === 'audio') return <img src={AUDIO_PLACEHOLDER_SRC} alt="Audio" className={styles.thumb} />;
  if (!video.youtubeId || broken) {
    return (
      <span className={`${styles.thumb} ${styles.noThumb}`} aria-hidden="true">
        ▶
      </span>
    );
  }
  return (
    <img
      src={`https://i.ytimg.com/vi/${encodeURIComponent(video.youtubeId)}/mqdefault.jpg`}
      alt=""
      loading="lazy"
      className={styles.thumb}
      onError={() => setBroken(true)}
    />
  );
}

interface LessonTileProps {
  video: Video;
  /** Page the lesson's back link returns to (default: "File của tôi"). */
  from?: string;
  /** Only for what the learner must know or do beyond the name (status, error, cancel, delete). */
  children?: ReactNode;
}

/** A ready lesson is one link; another lesson cannot be opened. */
export function LessonTile({ video, from, children }: LessonTileProps) {
  const content = (
    <>
      <Thumbnail video={video} />{' '}
      <span className={styles.title}>{videoTitle(video)}</span>
    </>
  );
  const state: LessonFrom | undefined = from ? { from } : undefined;
  return (
    <li className={styles.tile}>
      {video.status === 'ready' && video.id ? (
        <Link to={`/videos/${video.id}`} state={state} className={styles.link}>
          {content}
        </Link>
      ) : (
        <div className={styles.link}>{content}</div>
      )}
      {children}
    </li>
  );
}
