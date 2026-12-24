import { render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api';
import { AppProviders } from '../app/AppProviders';
import { createQueryClient } from '../app/queryClient';
import { fakeAudioElement } from '../test/fakeAudio';
import { codedProblem, json, mockBackend } from '../test/renderApp';
import { AudioUrlSourceContext } from './audioUrlSource';
import type { AudioUrlSource } from './audioUrlSource';
import { DEFAULT_PLAYER_CONFIG } from './player-controller';
import type { PlayerController } from './player-controller';
import { usePlayer } from './usePlayer';
import type { PlayerSource } from './usePlayer';

const media = vi.hoisted(() => ({ current: null as ReturnType<typeof fakeAudioElement> | null }));

const youtube = vi.hoisted(() => ({
  player: {
    seekTo: vi.fn(),
    playVideo: vi.fn(),
    pauseVideo: vi.fn(),
    getCurrentTime: () => 0,
    setPlaybackRate: vi.fn(),
    getAvailablePlaybackRates: () => [0.25, 0.5, 1, 2],
    destroy: vi.fn(),
  },
}));

vi.mock('./youtube', () => ({
  createYouTubePlayer: vi.fn(() => Promise.resolve(youtube.player)),
}));

// The real audio adapter, on a fake media element the test controls.
vi.mock('./audio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./audio')>();
  return {
    ...actual,
    createAudioPlayer: vi.fn(
      (host: HTMLElement, url: string, handlers: Parameters<typeof actual.createAudioPlayer>[2]) =>
        actual.createAudioPlayer(host, url, { ...handlers, createElement: () => media.current!.el }),
    ),
  };
});

const { createYouTubePlayer } = await import('./youtube');
const { createAudioPlayer } = await import('./audio');

const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000001';
const URL_1 = 'https://store.test/audio/one.m4a';
const URL_2 = 'https://store.test/audio/two.m4a';
const link = (url: string) => json(200, { url, expiresAt: '2026-12-13T10:15:00Z' });

const player = { current: null as PlayerController | null };

function Harness({ source }: { source: PlayerSource }) {
  const { attachHost, status, speeds, controller } = usePlayer(source, DEFAULT_PLAYER_CONFIG);
  useEffect(() => {
    player.current = controller;
  }, [controller]);
  return (
    <>
      <div ref={attachHost} data-testid="host" />
      <span data-testid="status">{status}</span>
      <span data-testid="speeds">{speeds.join(',')}</span>
    </>
  );
}

function renderHook(
  source: PlayerSource,
  routes: Parameters<typeof mockBackend>[0] = {},
  audioSource: AudioUrlSource | null = null,
) {
  const fetch = mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], ...routes });
  const api = createApiClient({ fetch });
  render(
    <AppProviders api={api} queryClient={createQueryClient()}>
      <AudioUrlSourceContext.Provider value={audioSource}>
        <Harness source={source} />
      </AudioUrlSourceContext.Provider>
    </AppProviders>,
  );
  const audioCalls = () =>
    fetch.mock.calls.filter(([u, init]) => u === `/api/videos/${VIDEO}/audio` && init.method === 'GET');
  return { fetch, audioCalls };
}

const status = () => screen.getByTestId('status').textContent;

beforeEach(() => {
  media.current = fakeAudioElement();
  vi.mocked(createYouTubePlayer).mockClear();
  vi.mocked(createAudioPlayer).mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('usePlayer source switch (spec 002 T042)', () => {
  it('uses the YouTube factory for a YouTube source', async () => {
    renderHook({ kind: 'youtube', youtubeId: 'abcdefghijk' });
    await waitFor(() => expect(status()).toBe('ready'));
    expect(createYouTubePlayer).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      'abcdefghijk',
      expect.anything(),
    );
    expect(createAudioPlayer).not.toHaveBeenCalled();
    expect(screen.getByTestId('speeds')).toHaveTextContent('0.5,1');
  });

  it('fetches the audio link and uses the audio factory for an audio source', async () => {
    const { audioCalls } = renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1)] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    expect(audioCalls()).toHaveLength(1);
    expect(createYouTubePlayer).not.toHaveBeenCalled();
    expect(createAudioPlayer).toHaveBeenCalledWith(expect.any(HTMLElement), URL_1, expect.anything());
    expect(screen.getByTestId('host').contains(media.current!.el)).toBe(true);
    expect(screen.getByTestId('speeds')).toHaveTextContent('0.5,0.75,1');
  });

  it('shows an error when the audio link cannot be fetched', async () => {
    renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [codedProblem(502, 'audio_store_unavailable')] },
    );
    await waitFor(() => expect(status()).toBe('error'));
    expect(createAudioPlayer).not.toHaveBeenCalled();
  });
});

describe('usePlayer injected audio source (spec 005 US5)', () => {
  it('gets the audio link from AudioUrlSourceContext instead of the learner api', async () => {
    const source = vi.fn<AudioUrlSource>(() => Promise.resolve({ url: URL_2 }));
    const { audioCalls } = renderHook({ kind: 'audio', videoId: VIDEO }, {}, source);
    await waitFor(() => expect(status()).toBe('ready'));
    expect(source).toHaveBeenCalledWith(VIDEO);
    expect(audioCalls()).toHaveLength(0);
    expect(createAudioPlayer).toHaveBeenCalledWith(expect.any(HTMLElement), URL_2, expect.anything());
  });

  it('goes to error when the injected source refuses', async () => {
    const { audioCalls } = renderHook({ kind: 'audio', videoId: VIDEO }, {}, () =>
      Promise.reject(new Error('no audio')),
    );
    await waitFor(() => expect(status()).toBe('error'));
    expect(audioCalls()).toHaveLength(0);
  });
});

describe('usePlayer expired audio link (spec 002 R5)', () => {
  it('on a media error fetches a new link once and keeps the position', async () => {
    const { audioCalls } = renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1), link(URL_2)] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    const el = media.current!.el;
    el.currentTime = 37.5;

    media.current!.failWith(2);
    await waitFor(() => expect(el.getAttribute('src')).toBe(URL_2));
    expect(audioCalls()).toHaveLength(2);
    expect(el.currentTime).toBe(37.5);
    expect(status()).toBe('ready');
  });

  it('goes on playing a listen from the last position after the new link (spec 007 R6)', async () => {
    renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1), link(URL_2)] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    // the harness stores the controller in an effect, which can run after the status shows
    await waitFor(() => expect(player.current).not.toBeNull());
    const el = media.current!.el;
    player.current!.playFull(30, 0.75);
    el.playbackRate = 1;

    media.current!.failWith(2);
    await waitFor(() => expect(el.getAttribute('src')).toBe(URL_2));
    await waitFor(() => expect(el.paused).toBe(false));
    expect(el.currentTime).toBe(30);
    expect(el.playbackRate).toBe(0.75);
    player.current!.stop();
  });

  it('goes to error when the media fails again before the new link loads', async () => {
    const { audioCalls } = renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1), link(URL_2)] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    media.current!.failWith(2);
    await waitFor(() => expect(media.current!.el.getAttribute('src')).toBe(URL_2));

    media.current!.failWith(2);
    await waitFor(() => expect(status()).toBe('error'));
    expect(audioCalls()).toHaveLength(2);
  });

  it('goes to error when the new link cannot be fetched', async () => {
    renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1), codedProblem(502, 'audio_store_unavailable')] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    media.current!.failWith(2);
    await waitFor(() => expect(status()).toBe('error'));
  });

  it('allows a new refresh after the new link has loaded (a long lesson)', async () => {
    const { audioCalls } = renderHook(
      { kind: 'audio', videoId: VIDEO },
      { [`GET /videos/${VIDEO}/audio`]: [link(URL_1), link(URL_2), link(URL_1)] },
    );
    await waitFor(() => expect(status()).toBe('ready'));
    media.current!.failWith(2);
    await waitFor(() => expect(media.current!.el.getAttribute('src')).toBe(URL_2));
    media.current!.el.dispatchEvent(new Event('loadedmetadata'));

    media.current!.failWith(2);
    await waitFor(() => expect(audioCalls()).toHaveLength(3));
    await waitFor(() => expect(media.current!.el.getAttribute('src')).toBe(URL_1));
    expect(status()).toBe('ready');
  });
});
