import { useCallback, useEffect, useState } from 'react';
import { createPlayerController, speedOptions } from './player-controller';
import type { PlayerConfig, PlayerController } from './player-controller';
import { createYouTubePlayer } from './youtube';
import type { YouTubePlayer } from './youtube';

export type PlayerStatus = 'loading' | 'ready' | 'error';

export interface UsePlayerResult {
  /** Callback ref for the element that hosts the YouTube iframe. */
  attachHost: (el: HTMLDivElement | null) => void;
  status: PlayerStatus;
  controller: PlayerController | null;
  /** Speeds the learner can choose (FR-024). */
  speeds: number[];
  playing: boolean;
}

/**
 * Creates the embedded YouTube player for a video and a sentence controller on top of it.
 * The iframe lives in a child element created here, so React never touches the YouTube DOM.
 */
export function usePlayer(youtubeId: string | undefined, config: PlayerConfig): UsePlayerResult {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState<{
    status: PlayerStatus;
    controller: PlayerController | null;
    speeds: number[];
  }>({ status: 'loading', controller: null, speeds: [1] });
  const [playing, setPlaying] = useState(false);
  const { padMs, minRangeS } = config;

  useEffect(() => {
    if (!host || !youtubeId) return;
    let cancelled = false;
    let player: YouTubePlayer | null = null;
    let controller: PlayerController | null = null;
    let unsubscribe: (() => void) | null = null;
    const mount = document.createElement('div');
    host.appendChild(mount);

    createYouTubePlayer(mount, youtubeId, {
      onError: () => {
        if (!cancelled) setState((s) => ({ ...s, status: 'error' }));
      },
    })
      .then((p) => {
        player = p;
        if (cancelled) {
          p.destroy();
          return;
        }
        controller = createPlayerController(p, { padMs, minRangeS });
        unsubscribe = controller.subscribe(setPlaying);
        setState({ status: 'ready', controller, speeds: speedOptions(p.getAvailablePlaybackRates()) });
      })
      .catch(() => {
        if (!cancelled) setState((s) => ({ ...s, status: 'error' }));
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
      controller?.dispose();
      player?.destroy();
      host.replaceChildren();
      setState({ status: 'loading', controller: null, speeds: [1] });
      setPlaying(false);
    };
  }, [host, youtubeId, padMs, minRangeS]);

  const attachHost = useCallback((el: HTMLDivElement | null) => setHost(el), []);
  return { attachHost, ...state, playing };
}
