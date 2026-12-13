// Audio lesson playback (spec 002 FR-023, research R5): a `PlayerLike` over a hidden
// `HTMLAudioElement`, so the sentence controller works unchanged on audio lessons.
// The source URL is a short-lived presigned link: it is never logged or stored.
import type { PlayerLike } from './player-controller';

/** Speeds offered on audio lessons (the same choices as on YouTube, FR-024). */
export const AUDIO_PLAYBACK_RATES: readonly number[] = [0.5, 0.75, 1];

export interface AudioPlayer extends PlayerLike {
  /**
   * Plays from a new URL (for example after the old link expired) and keeps the position.
   * Playback is paused; the controller starts it again on the next play.
   */
  setSource(url: string): void;
  /** Stops playback, drops the source and removes the element. */
  destroy(): void;
}

export interface AudioPlayerHandlers {
  /** A media error (network, decode, expired link…); `code` is `MediaError.code` when known. */
  onError(code: number | undefined): void;
  /** The media is loaded far enough to know its length (after the first URL and after `setSource`). */
  onLoaded?(): void;
  /** Creates the media element; injected in tests. */
  createElement?(): HTMLAudioElement;
}

/** Creates a hidden `<audio preload="auto">` inside `host` that plays `url`. */
export function createAudioPlayer(
  host: HTMLElement,
  url: string,
  handlers: AudioPlayerHandlers,
): AudioPlayer {
  const audio = handlers.createElement?.() ?? document.createElement('audio');
  audio.preload = 'auto';
  audio.hidden = true;
  audio.setAttribute('aria-hidden', 'true');
  let destroyed = false;

  const onError = () => {
    if (!destroyed) handlers.onError(audio.error?.code ?? undefined);
  };
  const onLoaded = () => {
    if (!destroyed) handlers.onLoaded?.();
  };
  audio.addEventListener('error', onError);
  audio.addEventListener('loadedmetadata', onLoaded);
  audio.src = url;
  host.appendChild(audio);

  return {
    seekTo(seconds) {
      audio.currentTime = Math.max(0, seconds);
    },
    playVideo() {
      // `play()` rejects when a pause comes first or the browser blocks it; the controller's
      // stop loop and the `error` event cover what matters, so the rejection is ignored.
      const p = audio.play() as Promise<void> | undefined;
      p?.catch(() => undefined);
    },
    pauseVideo() {
      audio.pause();
    },
    getCurrentTime() {
      return audio.currentTime;
    },
    setPlaybackRate(rate) {
      audio.playbackRate = rate;
    },
    getAvailablePlaybackRates() {
      return [...AUDIO_PLAYBACK_RATES];
    },
    setSource(next) {
      const at = audio.currentTime;
      audio.pause();
      audio.src = next;
      audio.load();
      // Before the metadata is loaded this sets the start position of the new source.
      audio.currentTime = at;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      audio.removeEventListener('error', onError);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio.remove();
    },
  };
}
