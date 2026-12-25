import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api';
import { recordingElsewhere } from '../../app/activity/recordingHeartbeat';
import { mockBackend, noContent, problem } from '../../test/renderApp';
import { createRecordingActivity } from './recordingActivity';

/** Spec 008 FR-013: recorded time is active study time, with no interaction and no focus needed. */
describe('createRecordingActivity', () => {
  let nowMs = 0;
  const onSent = vi.fn();

  function setup(answers: Response[] = [noContent()]) {
    const fetch = mockBackend({ 'POST /activity': answers });
    const activity = createRecordingActivity({ api: createApiClient({ fetch }), now: () => nowMs, flushS: 60, onSent });
    const sent = () =>
      fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as { activeSeconds: number; kind: string });
    return { activity, sent };
  }
  const settle = () => vi.advanceTimersByTimeAsync(0);
  /** Records for `seconds`, with a part every 5 s like the recorder. */
  async function record(activity: ReturnType<typeof createRecordingActivity>, seconds: number) {
    activity.running();
    for (let s = 5; s <= seconds; s += 5) {
      nowMs += 5000;
      activity.running();
      await settle();
    }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    nowMs = 0;
    onSent.mockReset();
    localStorage.clear();
    // no focus and a hidden page must not matter
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sends the recorded seconds as shadowing, about every flush time', async () => {
    const { activity, sent } = setup();
    await record(activity, 60);
    expect(sent()).toEqual([{ activeSeconds: 60, kind: 'shadowing' }]);
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('does not send paused time', async () => {
    const { activity, sent } = setup();
    await record(activity, 20);
    activity.paused();
    await settle();
    nowMs += 40_000;
    await record(activity, 10);
    activity.close();
    await settle();
    expect(sent().map((c) => c.activeSeconds)).toEqual([20, 10]);
  });

  it('does not count a long silence of the recorder, as after sleep', async () => {
    const { activity, sent } = setup();
    await record(activity, 10);
    nowMs += 3_600_000;
    activity.running();
    activity.close();
    await settle();
    expect(sent().map((c) => c.activeSeconds)).toEqual([10]);
  });

  it('keeps the seconds of a failed call for the next one', async () => {
    const { activity, sent } = setup([problem(500, 'down'), noContent()]);
    await record(activity, 20);
    activity.paused();
    await settle();
    await record(activity, 10);
    activity.close();
    await settle();
    expect(sent().map((c) => c.activeSeconds)).toEqual([20, 30]);
  });

  it('tells the other tabs while it records, and stops telling on pause and close', async () => {
    const { activity } = setup();
    expect(recordingElsewhere()).toBe(false);
    activity.running();
    expect(recordingElsewhere()).toBe(true);
    activity.paused();
    expect(recordingElsewhere()).toBe(false);
    activity.running();
    activity.close();
    expect(recordingElsewhere()).toBe(false);
    // a tab that died without saying so is forgotten after 10 s
    activity.running();
    vi.advanceTimersByTime(10_000);
    expect(recordingElsewhere()).toBe(false);
  });
});
