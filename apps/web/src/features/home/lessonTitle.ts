import type { HomeLesson } from '../../api/types';

/** The same fallback as the lesson tiles (`videoTitle`), for the few fields the home page gets. */
export const lessonTitle = (l: Pick<HomeLesson, 'title' | 'youtubeId' | 'source'>): string =>
  l.title || l.youtubeId || (l.source === 'audio' ? 'Bài học' : 'Video');
