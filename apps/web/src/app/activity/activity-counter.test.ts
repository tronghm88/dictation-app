import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityCounter, MAX_PENDING_S } from './activity-counter';

/** Spec 001 T126 (US7 scenario 2, FR-071). */
describe('ActivityCounter', () => {
  let nowMs = 0;
  const at = (s: number) => {
    nowMs = s * 1000;
  };
  const send = vi.fn<(seconds: number) => Promise<void>>();
  let counter: ActivityCounter;
  const interactAt = (...seconds: number[]) => {
    for (const s of seconds) {
      at(s);
      counter.interact();
    }
  };
  const sent = () => send.mock.calls.map(([s]) => s);

  beforeEach(() => {
    at(0);
    send.mockReset().mockResolvedValue(undefined);
    counter = new ActivityCounter({ now: () => nowMs, send });
  });

  it('drop() forgets the last interaction without counting it (spec 008)', async () => {
    interactAt(0, 20);
    at(50);
    counter.drop();
    interactAt(60, 70);
    await counter.flush();
    expect(sent()).toEqual([30]);
  });

  it('counts the time between interactions', async () => {
    interactAt(0, 20, 50, 60);
    await counter.flush();
    expect(sent()).toEqual([60]);
  });

  it('counts a gap of exactly the idle time, and nothing of a longer gap', async () => {
    interactAt(0, 120);
    await counter.flush();
    interactAt(241, 251);
    await counter.flush();
    expect(sent()).toEqual([120, 10]);
  });

  it('does not send a gap that is still open: it may become too long', async () => {
    interactAt(0, 10);
    at(60);
    await counter.flush();
    at(400);
    await counter.flush();
    interactAt(400, 405);
    await counter.flush();
    expect(sent()).toEqual([10, 5]);
  });

  it('uses the idle time of the settings', async () => {
    counter.setIdleGap(30);
    interactAt(0, 31, 61);
    await counter.flush();
    expect(sent()).toEqual([30]);
  });

  it('counts the last open gap when the learner leaves, unless it is too long', async () => {
    interactAt(0);
    at(15);
    counter.pause();
    at(60);
    interactAt(60);
    at(300);
    counter.pause();
    await counter.flush();
    expect(sent()).toEqual([15]);
  });

  it('counts nothing while it is paused', async () => {
    interactAt(0, 10);
    counter.pause();
    interactAt(40, 45);
    await counter.flush();
    expect(sent()).toEqual([15]);
  });

  it('counts nothing without an interaction, and sends nothing then', async () => {
    at(60);
    counter.pause();
    await counter.flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not over-count when the clock jumps back', async () => {
    interactAt(100, 50, 60);
    await counter.flush();
    expect(sent()).toEqual([10]);
  });

  it('keeps parts of a second for the next call', async () => {
    interactAt(0, 1.6);
    await counter.flush();
    interactAt(3.2);
    await counter.flush();
    expect(sent()).toEqual([1, 2]);
  });

  it('splits more than 120 seconds into several calls', async () => {
    interactAt(0, 100, 200, 250);
    await counter.flush();
    expect(sent()).toEqual([120, 120, 10]);
  });

  it('keeps a failed send for the next one', async () => {
    send.mockRejectedValueOnce(new Error('offline'));
    interactAt(0, 60);
    await counter.flush();
    interactAt(90);
    await counter.flush();
    expect(sent()).toEqual([60, 90]);
  });

  it('stops after the first failed call and keeps the rest too', async () => {
    send.mockRejectedValueOnce(new Error('offline'));
    interactAt(0, 100, 200);
    await counter.flush();
    expect(sent()).toEqual([120]);
    await counter.flush();
    expect(sent()).toEqual([120, 120, 80]);
  });

  it('never keeps more than the limit while sends fail', async () => {
    send.mockRejectedValue(new Error('offline'));
    for (let s = 0; s <= 3600; s += 60) {
      interactAt(s);
      await counter.flush();
    }
    send.mockReset().mockResolvedValue(undefined);
    await counter.flush();
    expect(sent().reduce((a, b) => a + b, 0)).toBe(MAX_PENDING_S);
  });

  it('does not send the same seconds twice while a call is open', async () => {
    let done = () => {};
    send.mockReturnValueOnce(new Promise<void>((r) => (done = r)));
    interactAt(0, 60);
    const first = counter.flush();
    interactAt(90);
    const second = counter.flush();
    done();
    await Promise.all([first, second]);
    await counter.flush();
    expect(sent()).toEqual([60, 30]);
  });

  it('on leaving, starts every call at once: the page may be gone before the first answer', () => {
    send.mockReturnValue(new Promise<void>(() => {}));
    interactAt(0, 100, 200);
    void counter.flushNow();
    expect(sent()).toEqual([120, 80]);
  });
});
