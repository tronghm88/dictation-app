// One lesson as a tile (fast 20261217-223000): thumbnail and name, in the library and "File của tôi".
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { LessonPractice, Video } from '../../api';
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

const DICTATION_STATUS: Record<LessonPractice['dictation'], string> = {
  not_started: 'chưa làm',
  in_progress: 'đang làm',
  done: 'xong',
};

/** ui-text "Lesson tiles" (spec 007 FR-034): a done quiz shows its latest final score. */
function quizStatus({ quiz, quizScore }: LessonPractice): string {
  if (quiz === 'not_started') return 'chưa làm';
  if (quiz === 'in_progress') return 'đang làm';
  return quizScore === null ? 'xong' : String(quizScore);
}

function PracticeStatus({ practice }: { practice: LessonPractice }) {
  return (
    <span className={styles.practice}>
      {practice.quiz !== 'unavailable' && <span>Nghe hiểu: {quizStatus(practice)}</span>}{' '}
      <span>Nghe chép: {DICTATION_STATUS[practice.dictation]}</span>
    </span>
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
      {video.status === 'ready' && video.practice && (
        <>
          {' '}
          <PracticeStatus practice={video.practice} />
        </>
      )}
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
