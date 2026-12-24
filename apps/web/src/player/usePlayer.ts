import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useApi } from '../app/auth/AuthContext';
import { createAudioPlayer } from './audio';
import { AudioUrlSourceContext } from './audioUrlSource';
import type { AudioUrlSource } from './audioUrlSource';
import type { AudioPlayer } from './audio';
import { createPlayerController, speedOptions } from './player-controller';
import type { PlayerConfig, PlayerController, PlayerLike } from './player-controller';
import { createYouTubePlayer } from './youtube';

export type PlayerStatus = 'loading' | 'ready' | 'error';

/** What the lesson plays: a YouTube video, or the stored audio of an audio lesson (spec 002). */
export type PlayerSource = { kind: 'youtube'; youtubeId: string } | { kind: 'audio'; videoId: string };

export interface UsePlayerResult {
  /** Callback ref for the element that hosts the YouTube iframe or the hidden audio element. */
  attachHost: (el: HTMLDivElement | null) => void;
  status: PlayerStatus;
  controller: PlayerController | null;
  /** Speeds the learner can choose (FR-024). */
  speeds: number[];
  /** True while a sentence or a listening plays; follows a pause made on the video. */
  playing: boolean;
}

type MountedPlayer = PlayerLike & { destroy(): void };

/**
 * Creates the player for a lesson source and a sentence controller on top of it. The YouTube
 * iframe or the audio element lives in a child element created here, so React never touches it.
 *
 * Audio lessons: the link to the stored audio is fetched on demand and expires after a short
 * time (spec 002 R5). On a media error the hook fetches a new link once and keeps the position;
 * if the media fails again before it loads, the player goes to `error`.
 */
export function usePlayer(source: PlayerSource | null, config: PlayerConfig): UsePlayerResult {
  const api = useApi();
  const injected = useContext(AudioUrlSourceContext);
  /** Audio links: from `AudioUrlSourceContext` when provided, else the learner api. */
  const getAudioUrl = useMemo<AudioUrlSource>(
    () => injected ?? ((id) => api.getAudioUrl(id)),
    [injected, api],
  );
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState<{
    status: PlayerStatus;
    controller: PlayerController | null;
    speeds: number[];
  }>({ status: 'loading', controller: null, speeds: [1] });
  const [playing, setPlaying] = useState(false);
  const { padMs, minRangeS } = config;
  const kind = source?.kind;
  const id = source ? (source.kind === 'youtube' ? source.youtubeId : source.videoId) : undefined;

  useEffect(() => {
    if (!host || !kind || !id) return;
    let cancelled = false;
    let player: MountedPlayer | null = null;
    let controller: PlayerController | null = null;
    let unsubscribe: (() => void) | null = null;
    const mount = document.createElement('div');
    host.appendChild(mount);
    const fail = () => {
      if (!cancelled) setState((s) => ({ ...s, status: 'error' }));
    };

    const create = async (): Promise<MountedPlayer> => {
      if (kind === 'youtube') return createYouTubePlayer(mount, id, { onError: fail });
      const { url } = await getAudioUrl(id);
      if (cancelled) throw new Error('cancelled');
      /** A new link may be fetched once per load; a successful load allows the next one. */
      let refreshAllowed = true;
      let refreshing = false;
      const audio: AudioPlayer = createAudioPlayer(mount, url, {
        onLoaded: () => {
          refreshAllowed = true;
        },
        onError: () => {
          if (cancelled || refreshing) return;
          if (!refreshAllowed) {
            fail();
            return;
          }
          refreshAllowed = false;
          refreshing = true;
          // A sentence play stops; a listening (spec 007) goes on from its position afterwards.
          const restore = controller?.suspendListening();
          if (!restore) controller?.stop();
          getAudioUrl(id)
            .then((fresh) => {
              if (cancelled) return;
              audio.setSource(fresh.url);
              restore?.();
            })
            .catch(fail)
            .finally(() => {
              refreshing = false;
            });
        },
      });
      return audio;
    };

    create()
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
      .catch(fail);

    return () => {
      cancelled = true;
      unsubscribe?.();
      controller?.dispose();
      player?.destroy();
      host.replaceChildren();
      setState({ status: 'loading', controller: null, speeds: [1] });
      setPlaying(false);
    };
  }, [getAudioUrl, host, kind, id, padMs, minRangeS]);

  const attachHost = useCallback((el: HTMLDivElement | null) => setHost(el), []);
  return { attachHost, ...state, playing };
}
