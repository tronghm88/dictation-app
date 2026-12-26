import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlaybackGate } from './playbackGate';

/** Spec 008 research R3: the recorder runs only while the lesson really plays. */
describe('createPlaybackGate', () => {
  let nowMs = 0;
  let hidden = false;
  const onAdvance = vi.fn<(positionS: number) => void>();
  const onStall = vi.fn<() => void>();
  let gate: ReturnType<typeof createPlaybackGate>;
  const at = (ms: number) => {
    nowMs = ms;
  };
  /** `check()` every 500 ms, like the session does. */
  const checkUntil = (ms: number) => {
    while (nowMs + 500 <= ms) {
      at(nowMs + 500);
      gate.check();
    }
  };

  beforeEach(() => {
    nowMs = 0;
    hidden = false;
    onAdvance.mockReset();
    onStall.mockReset();
    gate = createPlaybackGate({ now: () => nowMs, isHidden: () => hidden, onAdvance, onStall });
  });

  it('reports the first increase of the position, once', () => {
    gate.progress(12);
    gate.progress(12);
    expect(onAdvance).not.toHaveBeenCalled();
    at(200);
    gate.progress(12.2);
    at(400);
    gate.progress(12.4);
    expect(onAdvance.mock.calls).toEqual([[12.2]]);
  });

  it('reports a stall once after 1500 ms without an increase, and the next increase again', () => {
    gate.progress(0);
    gate.progress(0.2);
    checkUntil(1000);
    gate.progress(0.2);
    expect(onStall).not.toHaveBeenCalled();
    checkUntil(3000);
    expect(onStall).toHaveBeenCalledTimes(1);
    gate.progress(0.4);
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it('does not report a stall before the position ever moved', () => {
    gate.progress(5);
    checkUntil(10_000);
    expect(onStall).not.toHaveBeenCalled();
  });

  it('reports no stall while the page is hidden, and counts anew when it is shown', () => {
    gate.progress(0);
    gate.progress(0.2);
    hidden = true;
    checkUntil(10_000);
    hidden = false;
    at(10_500);
    gate.check();
    at(11_500);
    gate.check();
    expect(onStall).not.toHaveBeenCalled();
    at(12_100);
    gate.check();
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it('forgets everything on reset', () => {
    gate.progress(3);
    gate.progress(3.2);
    gate.reset();
    checkUntil(10_000);
    expect(onStall).not.toHaveBeenCalled();
    gate.progress(1);
    gate.progress(1.2);
    expect(onAdvance.mock.calls).toEqual([[3.2], [1.2]]);
  });

  it('takes a step back as the new position', () => {
    gate.progress(20);
    gate.progress(20.2);
    gate.progress(8);
    gate.progress(8.2);
    checkUntil(1000);
    expect(onStall).not.toHaveBeenCalled();
  });
});
