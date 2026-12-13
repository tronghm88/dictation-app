import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAudioElement } from '../test/fakeAudio';
import { createAudioPlayer } from './audio';

const URL_1 = 'https://store.test/audio/one.m4a';
const URL_2 = 'https://store.test/audio/two.m4a';

function setup() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const fake = fakeAudioElement();
  const onError = vi.fn();
  const onLoaded = vi.fn();
  const player = createAudioPlayer(host, URL_1, { onError, onLoaded, createElement: () => fake.el });
  return { host, fake, onError, onLoaded, player };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createAudioPlayer (spec 002 R5, T040)', () => {
  it('adds a hidden audio element with preload="auto" and the source', () => {
    const { host, fake } = setup();
    expect(host.contains(fake.el)).toBe(true);
    expect(fake.el.preload).toBe('auto');
    expect(fake.el.hidden).toBe(true);
    expect(fake.el.getAttribute('src')).toBe(URL_1);
  });

  it('seekTo sets currentTime (never below 0)', () => {
    const { fake, player } = setup();
    player.seekTo(12.5, true);
    expect(fake.el.currentTime).toBe(12.5);
    expect(player.getCurrentTime()).toBe(12.5);
    player.seekTo(-1, true);
    expect(fake.el.currentTime).toBe(0);
  });

  it('playVideo / pauseVideo call play / pause', () => {
    const { fake, player } = setup();
    player.playVideo();
    player.pauseVideo();
    expect(fake.calls).toEqual(['play', 'pause']);
  });

  it('ignores a rejected play() (for example a pause that came first)', async () => {
    const { fake, player } = setup();
    vi.mocked(fake.el.play).mockReturnValueOnce(Promise.reject(new DOMException('aborted', 'AbortError')));
    expect(() => player.playVideo()).not.toThrow();
    await Promise.resolve();
  });

  it('setPlaybackRate sets playbackRate; the rates are 0.5, 0.75 and 1', () => {
    const { fake, player } = setup();
    player.setPlaybackRate(0.75);
    expect(fake.el.playbackRate).toBe(0.75);
    expect(player.getAvailablePlaybackRates()).toEqual([0.5, 0.75, 1]);
  });

  it('an error event calls onError with the media error code', () => {
    const { fake, onError } = setup();
    fake.failWith(2);
    expect(onError).toHaveBeenCalledWith(2);
  });

  it('loadedmetadata calls onLoaded', () => {
    const { fake, onLoaded } = setup();
    fake.el.dispatchEvent(new Event('loadedmetadata'));
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('setSource switches the URL and keeps the position', () => {
    const { fake, player } = setup();
    fake.el.currentTime = 42.3;
    player.setSource(URL_2);
    expect(fake.el.getAttribute('src')).toBe(URL_2);
    expect(fake.calls).toEqual(['pause', 'load']);
    expect(fake.el.currentTime).toBe(42.3);
  });

  it('destroy removes the element and its source, and stops listening', () => {
    const { host, fake, onError, player } = setup();
    player.destroy();
    expect(host.contains(fake.el)).toBe(false);
    expect(fake.el.hasAttribute('src')).toBe(false);
    expect(fake.calls).toEqual(['pause', 'load']);
    fake.failWith(2);
    expect(onError).not.toHaveBeenCalled();
    expect(() => player.destroy()).not.toThrow();
  });
});
