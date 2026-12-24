// Thin wrapper over the YouTube IFrame Player API (FR-020, research R8). Only the calls the app
// needs are typed. The script is loaded once per page.
import type { PlaybackEvent, PlayerLike } from './player-controller';

export interface YouTubePlayer extends PlayerLike {
  destroy(): void;
}

interface PlayerEvent {
  target: YouTubePlayer;
  data?: number;
}

interface YouTubePlayerOptions {
  videoId: string;
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: PlayerEvent) => void;
    onError?: (e: PlayerEvent) => void;
    onStateChange?: (e: PlayerEvent) => void;
  };
}

/** `YT.PlayerState` values the app reacts to (buffering and cued are not events for it). */
const STATE_EVENTS: Partial<Record<number, PlaybackEvent>> = { 0: 'ended', 1: 'playing', 2: 'paused' };

export interface YouTubeNamespace {
  Player: new (host: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const YOUTUBE_API_SRC = 'https://www.youtube.com/iframe_api';

/**
 * Player parameters: captions off by default (`cc_load_policy=0`, H-10), no related videos,
 * inline on iOS, and no YouTube controls or keyboard so the app controls playback.
 */
export function playerVars(origin: string): Record<string, string | number> {
  return {
    cc_load_policy: 0,
    rel: 0,
    playsinline: 1,
    controls: 0,
    disablekb: 1,
    fs: 0,
    iv_load_policy: 3,
    enablejsapi: 1,
    origin,
  };
}

let loading: Promise<YouTubeNamespace> | null = null;

/** Loads the IFrame API script once and resolves with `window.YT`. */
export function loadYouTubeApi(): Promise<YouTubeNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  loading ??= new Promise<YouTubeNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('YouTube API did not load'));
    };
    const script = document.createElement('script');
    script.src = YOUTUBE_API_SRC;
    script.async = true;
    script.onerror = () => {
      loading = null;
      reject(new Error('YouTube API script failed to load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Creates a player inside `host` (the host's child is replaced by the YouTube iframe). */
export async function createYouTubePlayer(
  host: HTMLElement,
  youtubeId: string,
  handlers: { onError: (code: number | undefined) => void },
): Promise<YouTubePlayer> {
  const YT = await loadYouTubeApi();
  return new Promise<YouTubePlayer>((resolve) => {
    const listeners = new Set<(event: PlaybackEvent) => void>();
    const onPlaybackEvent = (listener: (event: PlaybackEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
    new YT.Player(host, {
      videoId: youtubeId,
      width: '100%',
      height: '100%',
      playerVars: playerVars(window.location.origin),
      events: {
        onReady: (e) => resolve(Object.assign(e.target, { onPlaybackEvent })),
        onError: (e) => handlers.onError(e.data),
        onStateChange: (e) => {
          const event = e.data === undefined ? undefined : STATE_EVENTS[e.data];
          if (event) for (const listener of listeners) listener(event);
        },
      },
    });
  });
}
