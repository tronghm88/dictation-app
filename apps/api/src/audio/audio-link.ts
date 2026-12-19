import { ProblemException } from '../common/http/problem';
import type { AudioStore } from './audio-store';
import { storeCall } from './store-call';

/** `AudioUrl` of packages/contracts/openapi.yaml. */
export interface AudioUrlDto {
  url: string;
  expiresAt: string;
}

/**
 * The short-lived play link of a lesson the caller may read (spec 002 FR-024b). Shared by the
 * learner route `GET /videos/{id}/audio` and the admin editor route
 * `GET /admin/library/{videoId}/audio` (spec 005 US5); each route checks access first.
 * 409 `not_audio` for a YouTube lesson, 409 `video_not_ready` without a playback file, 502/503
 * from the store. The URL is a bearer credential until it expires: never log it.
 */
export async function audioPlayLink(
  store: AudioStore,
  ttlS: number,
  video: { source: string; audioKey: string | null },
): Promise<AudioUrlDto> {
  if (video.source !== 'audio') {
    throw new ProblemException(409, { code: 'not_audio', detail: 'This lesson is a YouTube video, not an audio file' });
  }
  if (!video.audioKey) {
    throw new ProblemException(409, { code: 'video_not_ready', detail: 'The audio of this lesson is not ready yet' });
  }
  const key = video.audioKey;
  const link = await storeCall(() => store.presignGet(key, ttlS));
  return { url: link.url, expiresAt: link.expiresAt.toISOString() };
}
