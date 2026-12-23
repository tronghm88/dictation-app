import { act, renderHook } from '@testing-library/react';
import { defaultGradingConfig } from '@dictation/grading';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api';
import type { AttemptProgress } from '../../api';
import { codedProblem, json, mockBackend, noContent, problem } from '../../test/renderApp';
import type { Segment, SegmentStatus } from './lessonModel';
import { SAVE_INTERVAL_MS, useAttempt, useLessonProgress, useLessonSession } from './useAttempt';

const segment: Segment = {
  id: 'seg-1',
  idx: 0,
  start: 1,
  end: 2.5,
  text: 'I am 20.',
  editedText: null,
  translationVi: 'Tôi 20 tuổi.',
  lowConfidenceWordIdx: [],
  properNouns: [],
};

const attempt = (over: Partial<AttemptProgress> = {}): AttemptProgress => ({
  id: 'att-1',
  segmentId: 'seg-1',
  status: 'in_progress',
  replaysFull: 0,
  replaysPartial: 0,
  submits: 0,
  hintLevel: 0,
  revealedWordIdx: [],
  ...over,
});

type Fetch = ReturnType<typeof mockBackend>;

const calls = (fetch: Fetch, method: string, path: string) =>
  fetch.mock.calls.filter(([u, init]) => init.method === method && u.replace(/^\/api/, '') === path);
const bodyOf = (call: [string, RequestInit] | undefined) =>
  JSON.parse(String(call?.[1].body)) as Record<string, unknown>;

/** Lets pending promises and timers run. */
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

function setup(
  routes: Parameters<typeof mockBackend>[0],
  opts: {
    status?: SegmentStatus;
    initial?: AttemptProgress | null;
    initialScore?: number | null;
    seg?: Segment;
    timelineVersion?: number | null;
  } = {},
) {
  const fetch = mockBackend({
    'POST /sessions': [json(201, { id: 'ses-1' })],
    'POST /attempts': [json(201, attempt())],
    'PATCH /attempts/att-1': [noContent()],
    'POST /attempts/att-1/finish': [json(200, { score: 97, firstSubmitAccuracy: 1, lessonCompleted: false })],
    ...routes,
  });
  const api = createApiClient({ fetch });
  api.setAccessToken('tok');
  const onStatusChange = vi.fn();
  const onLessonCompleted = vi.fn();
  const onScoreChange = vi.fn();
  const onNotFound = vi.fn();
  const onLessonUpdated = vi.fn();
  const hook = renderHook(
    ({ seg }) => {
      const session = useLessonSession(api, 'vid-1');
      return useAttempt({
        api,
        segment: seg,
        status: opts.status ?? 'none',
        initial: opts.initial ?? null,
        initialScore: opts.initialScore ?? null,
        ensureSession: session.ensureSession,
        resetSession: session.resetSession,
        grading: defaultGradingConfig,
        onStatusChange,
        onLessonCompleted,
        onScoreChange,
        onNotFound,
        timelineVersion: opts.timelineVersion,
        onLessonUpdated,
      });
    },
    { initialProps: { seg: opts.seg ?? segment } },
  );
  return { fetch, hook, onStatusChange, onLessonCompleted, onScoreChange, onNotFound, onLessonUpdated };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useAttempt — replays (H-01, FR-032b)', () => {
  it('does not count the first play, counts each later replay, and creates the attempt lazily', async () => {
    const { fetch, hook, onStatusChange } = setup({});
    expect(fetch).not.toHaveBeenCalled();

    act(() => hook.result.current.registerPlay('full'));
    await settle();
    expect(hook.result.current.replaysFull).toBe(0);
    expect(calls(fetch, 'POST', '/sessions')).toHaveLength(1);
    expect(bodyOf(calls(fetch, 'POST', '/attempts')[0])).toEqual({ sessionId: 'ses-1', segmentId: 'seg-1' });
    expect(onStatusChange).toHaveBeenCalledWith('seg-1', 'in_progress');

    act(() => hook.result.current.registerPlay('full'));
    act(() => hook.result.current.registerPlay('slow'));
    expect(hook.result.current.replaysFull).toBe(2);
  });

  it('counts range replays separately with their time ranges', async () => {
    const { fetch, hook } = setup({});
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerRangePlay({ fromS: 1.2, toS: 2 }));
    await settle(SAVE_INTERVAL_MS);
    expect(hook.result.current.replaysPartial).toBe(1);
    expect(hook.result.current.replaysFull).toBe(0);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last).toMatchObject({ replaysPartial: 1, partialRanges: [{ fromS: 1.2, toS: 2 }] });
  });
});

describe('useAttempt — saving (R11, clarification Q3)', () => {
  it('sends at most one PATCH per 2 s, with counts only and never the typed text', async () => {
    const { fetch, hook } = setup({});
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    act(() => {
      hook.result.current.check('a secret answer');
    });
    await settle();
    const patches = () => calls(fetch, 'PATCH', '/attempts/att-1');
    expect(patches().length).toBeLessThanOrEqual(1);

    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(patches().at(-1));
    // 2 replays open level 1 (#20261223-102117)
    expect(last).toMatchObject({ replaysFull: 2, submits: 1, hintLevel: 1, revealedWordIdx: [] });
    expect(Object.keys(last).sort()).toEqual(
      [
        'hintLevel',
        'hintsUsed',
        'partialRanges',
        'replaysFull',
        'replaysPartial',
        'revealedWordIdx',
        'submits',
        'timeSpentMs',
      ].sort(),
    );
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('secret');
  });

  it('saves at once with keepalive when the page is hidden', async () => {
    const { fetch, hook } = setup({});
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS * 2);
    act(() => hook.result.current.registerPlay('full'));
    act(() => hook.result.current.registerPlay('full'));
    const before = calls(fetch, 'PATCH', '/attempts/att-1').length;

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    const patches = calls(fetch, 'PATCH', '/attempts/att-1');
    expect(patches.length).toBe(before + 1);
    expect(patches.at(-1)?.[1].keepalive).toBe(true);
    expect(bodyOf(patches.at(-1))).toMatchObject({ replaysFull: 2 });
  });

  it('shows a message when progress cannot be saved, and keeps working', async () => {
    const { hook } = setup({ 'PATCH /attempts/att-1': [problem(500, 'Down')] });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    expect(hook.result.current.saveError).toMatch(/Không lưu được tiến độ/);
    expect(hook.result.current.replaysFull).toBe(1);
  });
});

describe('useAttempt — lesson removed (404 video_not_found, spec 004 US5)', () => {
  const gone = () => problem(404, 'Not found');

  it('POST /attempts 404: leaves the lesson, no save error', async () => {
    const { fetch, hook, onNotFound } = setup({ 'POST /attempts': [gone()] });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS * 3);
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(hook.result.current.saveError).toBeNull();
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(1);
  });

  it('PATCH /attempts 404: stops the 2 s retries and leaves the lesson', async () => {
    const { fetch, hook, onNotFound } = setup({ 'PATCH /attempts/att-1': [gone()] });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS * 5);
    hook.unmount();
    await settle();
    expect(calls(fetch, 'PATCH', '/attempts/att-1')).toHaveLength(1);
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(hook.result.current.saveError).toBeNull();
  });

  it('finish 404: leaves the lesson, no result error and no retry', async () => {
    const { fetch, hook, onNotFound } = setup({ 'POST /attempts/att-1/finish': [gone()] });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.skip());
    await settle();
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(hook.result.current.saveError).toBeNull();
    act(() => hook.result.current.retrySave());
    await settle(SAVE_INTERVAL_MS);
    expect(calls(fetch, 'POST', '/attempts/att-1/finish')).toHaveLength(1);
  });
});

describe('useAttempt — sessions', () => {
  it('opens a new session once when the api says the session has ended (409)', async () => {
    const { fetch, hook } = setup({
      'POST /sessions': [json(201, { id: 'ses-1' }), json(201, { id: 'ses-2' })],
      'POST /attempts': [problem(409, 'session_ended'), json(201, attempt())],
    });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    const posts = calls(fetch, 'POST', '/attempts');
    expect(posts).toHaveLength(2);
    expect(bodyOf(posts[1])).toMatchObject({ sessionId: 'ses-2' });
    expect(hook.result.current.saveError).toBeNull();
  });
});

describe('useAttempt — resume (FR-032b)', () => {
  it('restores counts from the open attempt of the lesson; the next play is a replay', async () => {
    const { fetch, hook } = setup(
      {},
      { status: 'in_progress', initial: attempt({ replaysFull: 9, submits: 2 }) },
    );
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.replaysFull).toBe(9);
    expect(hook.result.current.submits).toBe(2);
    act(() => hook.result.current.registerPlay('full'));
    expect(hook.result.current.replaysFull).toBe(10);
    await settle(SAVE_INTERVAL_MS);
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(0);
    expect(bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1))).toMatchObject({ replaysFull: 10 });
  });

  it('continues the saved time and replayed ranges of the open attempt (no reset to this device)', async () => {
    const saved = [{ fromS: 1.2, toS: 2 }];
    const { fetch, hook } = setup(
      {},
      {
        status: 'in_progress',
        initial: attempt({ replaysFull: 1, replaysPartial: 1, partialRanges: saved, timeSpentMs: 30_000 }),
      },
    );
    await settle(5_000);
    act(() => hook.result.current.registerRangePlay({ fromS: 1.5, toS: 2.2 }));
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last.partialRanges).toEqual([...saved, { fromS: 1.5, toS: 2.2 }]);
    expect(last.replaysPartial).toBe(2);
    // saved time + time on this device
    expect(last.timeSpentMs).toBeGreaterThanOrEqual(35_000);
    expect(last.timeSpentMs).toBeLessThan(35_000 + SAVE_INTERVAL_MS * 2);
  });

  it('continues the saved time and ranges of an attempt loaded with POST /attempts (200)', async () => {
    const saved = [{ fromS: 1.1, toS: 1.9 }];
    const { fetch, hook } = setup(
      {
        'POST /attempts': [
          json(200, attempt({ replaysPartial: 1, partialRanges: saved, timeSpentMs: 12_000 })),
        ],
      },
      { status: 'in_progress' },
    );
    await settle(5_000);
    act(() => hook.result.current.registerRangePlay({ fromS: 1.4, toS: 2 }));
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last.partialRanges).toEqual([...saved, { fromS: 1.4, toS: 2 }]);
    expect(last.timeSpentMs).toBeGreaterThanOrEqual(17_000);
    expect(last.timeSpentMs).toBeLessThan(17_000 + SAVE_INTERVAL_MS * 2);
  });

  it('continues the saved hintsUsed list of the open attempt (new entries are appended)', async () => {
    const saved = [{ level: 1, at: '2026-12-10T08:00:00.000Z' }];
    const { fetch, hook } = setup(
      {},
      { status: 'in_progress', initial: attempt({ replaysFull: 3, hintLevel: 1, hintsUsed: saved }) },
    );
    act(() => hook.result.current.registerPlay('full')); // replay 4 -> level 2 unlocks
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1)) as { hintsUsed: unknown[] };
    expect(last.hintsUsed).toHaveLength(2);
    expect(last.hintsUsed[0]).toEqual(saved[0]);
    expect(last.hintsUsed[1]).toMatchObject({ level: 2 });
  });

  it('continues the saved hintsUsed list of an attempt loaded with POST /attempts (200)', async () => {
    const saved = [{ level: 1, at: '2026-12-10T08:00:00.000Z' }];
    const { fetch, hook } = setup(
      { 'POST /attempts': [json(200, attempt({ replaysFull: 7, hintLevel: 1, hintsUsed: saved }))] },
      { status: 'in_progress' },
    );
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1)) as { hintsUsed: unknown[] };
    expect(last.hintsUsed[0]).toEqual(saved[0]);
  });

  it('loads the in-progress attempt of another sentence with POST /attempts (200)', async () => {
    const { hook } = setup(
      { 'POST /attempts': [json(200, attempt({ replaysFull: 4, submits: 1, hintLevel: 0 }))] },
      { status: 'in_progress' },
    );
    expect(hook.result.current.loading).toBe(true);
    await settle();
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.replaysFull).toBe(4);
    expect(hook.result.current.submits).toBe(1);
  });
});

describe('useAttempt — check, finish, skip, redo (FR-028, FR-029, FR-032a)', () => {
  it('ignores an empty answer', () => {
    const { hook } = setup({});
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('  ,. ');
    });
    expect(outcome).toBe('empty');
    expect(hook.result.current.submits).toBe(0);
  });

  it('does not accept a contraction for the full form (owner decision 2026-12-10)', async () => {
    const { hook } = setup({});
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check("I'm twenty");
    });
    expect(outcome).toBe('incorrect');
    await settle();
  });

  it('marks a wrong answer incorrect and counts the check', async () => {
    const { hook } = setup({});
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('I am 21');
    });
    expect(outcome).toBe('incorrect');
    expect(hook.result.current.submits).toBe(1);
    expect(hook.result.current.status).toBe('in_progress');
    await settle();
  });

  it('completes on a normalised match and finishes with the first check text', async () => {
    const { fetch, hook, onStatusChange } = setup({});
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    act(() => {
      hook.result.current.check('I am 21');
    });
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('i am TWENTY!');
    });
    expect(outcome).toBe('correct');
    expect(hook.result.current.status).toBe('completed');
    // Local score at once (FR-034): 100 − 3 × 1 replay.
    expect(hook.result.current.score).toBe(97);
    await settle();
    const finish = calls(fetch, 'POST', '/attempts/att-1/finish');
    expect(finish).toHaveLength(1);
    expect(bodyOf(finish[0])).toMatchObject({
      outcome: 'completed',
      firstSubmitText: 'I am 21',
      finalProgress: { replaysFull: 1, submits: 2 },
    });
    expect(onStatusChange).toHaveBeenLastCalledWith('seg-1', 'completed');
    // No PATCH after finishing.
    const patchesAfter = calls(fetch, 'PATCH', '/attempts/att-1').length;
    await settle(SAVE_INTERVAL_MS * 2);
    expect(calls(fetch, 'PATCH', '/attempts/att-1')).toHaveLength(patchesAfter);
  });

  it('does not send a later check as the first one when the attempt was resumed (FR-061)', async () => {
    const { fetch, hook } = setup({}, { initial: attempt({ submits: 1 }) });
    act(() => void hook.result.current.check('I am 20'));
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({ outcome: 'completed', firstSubmitText: null });
  });

  it('nor when the open attempt is only found while starting one (200)', async () => {
    const { fetch, hook } = setup({ 'POST /attempts': [json(200, attempt({ submits: 2 }))] });
    act(() => void hook.result.current.check('I am 20'));
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({ firstSubmitText: null });
  });

  it('uses the corrected answer when there is one (F-16)', () => {
    const { hook } = setup({}, { seg: { ...segment, editedText: 'She sells shells on the shore.' } });
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('she sells shells on the shore');
    });
    expect(outcome).toBe('correct');
  });

  it('skips with score 0', async () => {
    const { fetch, hook, onStatusChange } = setup({
      'POST /attempts/att-1/finish': [
        json(200, { score: 0, firstSubmitAccuracy: null, lessonCompleted: true }),
      ],
    });
    act(() => hook.result.current.skip());
    expect(hook.result.current.status).toBe('skipped');
    expect(hook.result.current.score).toBe(0);
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({
      outcome: 'skipped',
      firstSubmitText: null,
    });
    expect(onStatusChange).toHaveBeenLastCalledWith('seg-1', 'skipped');
  });

  it('reports a lesson completed by the server', async () => {
    const { hook, onLessonCompleted } = setup({
      'POST /attempts/att-1/finish': [
        json(200, { score: 0, firstSubmitAccuracy: null, lessonCompleted: true }),
      ],
    });
    act(() => hook.result.current.skip());
    await settle();
    expect(onLessonCompleted).toHaveBeenCalledOnce();
  });

  it('keeps the result and offers a retry when finishing fails', async () => {
    const { fetch, hook } = setup({
      'POST /attempts/att-1/finish': [
        problem(503, 'Down'),
        json(200, { score: 100, lessonCompleted: false }),
      ],
    });
    act(() => {
      hook.result.current.check('I am twenty');
    });
    await settle();
    expect(hook.result.current.status).toBe('completed');
    expect(hook.result.current.saveError).toMatch(/Không lưu được kết quả/);
    act(() => hook.result.current.retrySave());
    await settle();
    expect(hook.result.current.saveError).toBeNull();
    expect(calls(fetch, 'POST', '/attempts/att-1/finish')).toHaveLength(2);
  });

  it('redo starts a new attempt with counts at 0 (FR-032a)', async () => {
    const { fetch, hook, onStatusChange } = setup(
      {
        'POST /attempts': [json(201, attempt({ id: 'att-2' }))],
        'PATCH /attempts/att-2': [noContent()],
      },
      { status: 'completed' },
    );
    expect(hook.result.current.status).toBe('completed');
    act(() => hook.result.current.redo());
    await settle();
    expect(hook.result.current.status).toBe('in_progress');
    expect(hook.result.current.replaysFull).toBe(0);
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(1);
    expect(onStatusChange).toHaveBeenLastCalledWith('seg-1', 'in_progress');
    // The first play of the new attempt is not counted.
    act(() => hook.result.current.registerPlay('full'));
    expect(hook.result.current.replaysFull).toBe(0);
  });

  it('shows the saved score of a finished sentence (after reload); redo clears it', async () => {
    const { hook, onScoreChange } = setup(
      { 'POST /attempts': [json(201, attempt({ id: 'att-2' }))] },
      { status: 'completed', initialScore: 88 },
    );
    expect(hook.result.current.score).toBe(88);
    act(() => hook.result.current.redo());
    expect(hook.result.current.score).toBeNull();
    expect(onScoreChange).toHaveBeenLastCalledWith('seg-1', null);
    await settle();
  });

  it('reports the local score at once and then the score of the api', async () => {
    const { hook, onScoreChange } = setup({
      'POST /attempts/att-1/finish': [
        json(200, { score: 95, firstSubmitAccuracy: 1, lessonCompleted: false }),
      ],
    });
    act(() => {
      hook.result.current.check('I am twenty');
    });
    expect(onScoreChange).toHaveBeenLastCalledWith('seg-1', 100);
    await settle();
    expect(hook.result.current.score).toBe(95);
    expect(onScoreChange).toHaveBeenLastCalledWith('seg-1', 95);
  });

  it('only listens (no attempt) when a finished sentence is played', async () => {
    const { fetch, hook } = setup({}, { status: 'completed' });
    act(() => hook.result.current.registerPlay('full'));
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    expect(fetch).not.toHaveBeenCalled();
    expect(hook.result.current.replaysFull).toBe(0);
  });
});

describe('useAttempt — hint ladder (US3, T088)', () => {
  /** First play (not counted) and `n` replays. */
  async function replay(hook: ReturnType<typeof setup>['hook'], n: number) {
    const levels: number[] = [];
    act(() => {
      hook.result.current.registerPlay('full');
    });
    await settle();
    for (let k = 0; k < n; k++) {
      act(() => {
        levels.push(hook.result.current.registerPlay(k % 2 ? 'slow' : 'full'));
      });
    }
    return levels;
  }

  it('unlocks levels at 2 / 4 / 6 / 8 replays (full or slow) and returns the new level (#20261223-102117)', async () => {
    const { hook } = setup({});
    const levels = await replay(hook, 8);
    expect(levels).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    expect(hook.result.current.hintLevel).toBe(4);
  });

  it('uses the thresholds of the grading config', async () => {
    const { hook } = setupWith({ ...defaultGradingConfig, hint: { replaysPerLevel: [2, 1, 1, 1] } });
    await replay(hook, 3);
    expect(hook.result.current.hintLevel).toBe(2);
  });

  it('does not unlock levels with time-range replays (owner decision)', async () => {
    const { hook } = setup({});
    await replay(hook, 1);
    for (let k = 0; k < 5; k++) act(() => hook.result.current.registerRangePlay({ fromS: 1.2, toS: 2 }));
    expect(hook.result.current.hintLevel).toBe(0);
  });

  it('records each unlocked level in hintsUsed and saves it with the hint level', async () => {
    const { fetch, hook } = setup({});
    await replay(hook, 4);
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last).toMatchObject({ hintLevel: 2, replaysFull: 4 });
    const used = last.hintsUsed as { level?: number; wordIdx?: number; at?: string }[];
    expect(used.map((u) => u.level)).toEqual([1, 2]);
    for (const u of used) {
      expect(Object.keys(u).sort()).toEqual(['at', 'level']);
      expect(new Date(String(u.at)).toISOString()).toBe(u.at);
    }
  });

  it('reveals a word only from level 1, once per word, and records it (H-08)', async () => {
    const { fetch, hook } = setup({});
    act(() => hook.result.current.revealWord(1));
    expect(hook.result.current.revealedWordIdx).toEqual([]);
    await replay(hook, 2);
    act(() => hook.result.current.revealWord(1));
    act(() => hook.result.current.revealWord(1));
    act(() => hook.result.current.revealWord(99));
    expect(hook.result.current.revealedWordIdx).toEqual([1]);
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last.revealedWordIdx).toEqual([1]);
    expect(last.hintsUsed).toEqual([
      { level: 1, at: expect.any(String) },
      { level: 1, wordIdx: 1, at: expect.any(String) },
    ]);
  });

  it('a revealed word must still be typed; the score counts revealed words (H-11)', async () => {
    const { fetch, hook } = setup({});
    await replay(hook, 2);
    act(() => hook.result.current.revealWord(2)); // "20"
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('I am');
    });
    expect(outcome).toBe('incorrect');
    act(() => {
      outcome = hook.result.current.check('I am 20');
    });
    expect(outcome).toBe('correct');
    // 100 − 3 × 2 − 10 × 1
    expect(hook.result.current.score).toBe(84);
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({
      outcome: 'completed',
      finalProgress: { replaysFull: 2, hintLevel: 1, revealedWordIdx: [2] },
    });
  });

  it('shows the full sentence only at level 4: outcome revealed, score 0', async () => {
    const { fetch, hook, onStatusChange } = setup({
      'POST /attempts/att-1/finish': [
        json(200, { score: 0, firstSubmitAccuracy: null, lessonCompleted: false }),
      ],
    });
    await replay(hook, 7);
    act(() => hook.result.current.showFullSentence());
    expect(hook.result.current.status).toBe('in_progress');
    act(() => {
      hook.result.current.registerPlay('full');
    });
    act(() => hook.result.current.showFullSentence());
    expect(hook.result.current.status).toBe('revealed');
    expect(hook.result.current.score).toBe(0);
    expect(onStatusChange).toHaveBeenLastCalledWith('seg-1', 'revealed');
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({
      outcome: 'revealed',
      finalProgress: { replaysFull: 8, hintLevel: 4 },
    });
  });

  it('restores the hint level and revealed words of the open attempt (FR-032b)', () => {
    const { hook } = setup(
      {},
      { status: 'in_progress', initial: attempt({ replaysFull: 4, hintLevel: 2, revealedWordIdx: [0] }) },
    );
    expect(hook.result.current.hintLevel).toBe(2);
    expect(hook.result.current.revealedWordIdx).toEqual([0]);
  });

  it('derives the level from restored replays when the saved level is lower', async () => {
    const { hook } = setup(
      { 'POST /attempts': [json(200, attempt({ replaysFull: 4, hintLevel: 0 }))] },
      { status: 'in_progress' },
    );
    await settle();
    expect(hook.result.current.hintLevel).toBe(2);
  });

  it('reveals by original word index: "I am 21." has 3 words (4 tokens)', async () => {
    const { fetch, hook } = setup({}, { seg: { ...segment, editedText: 'I am 21.' } });
    await replay(hook, 5);
    act(() => hook.result.current.revealWord(3));
    expect(hook.result.current.revealedWordIdx).toEqual([]);
    act(() => hook.result.current.revealWord(2));
    expect(hook.result.current.revealedWordIdx).toEqual([2]);
    await settle(SAVE_INTERVAL_MS);
    expect(bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1)).revealedWordIdx).toEqual([2]);
  });

  it('ignores saved indexes outside the sentence words (old token indexes): not shown, saved or scored', async () => {
    const { fetch, hook } = setup(
      {},
      {
        status: 'in_progress',
        initial: attempt({ replaysFull: 5, hintLevel: 1, revealedWordIdx: [1, 3, 5] }),
      },
    );
    expect(hook.result.current.revealedWordIdx).toEqual([1]);
    act(() => {
      hook.result.current.registerPlay('full');
    });
    await settle(SAVE_INTERVAL_MS);
    expect(bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1)).revealedWordIdx).toEqual([1]);
    act(() => {
      hook.result.current.check('I am 20');
    });
    // 100 − 3 × 6 − 10 × 1
    expect(hook.result.current.score).toBe(72);
    await settle();
  });

  it('ignores out-of-range indexes from the server attempt when it is loaded later', async () => {
    const { hook } = setup(
      { 'POST /attempts': [json(200, attempt({ replaysFull: 5, hintLevel: 1, revealedWordIdx: [0, 7] }))] },
      { status: 'in_progress' },
    );
    await settle();
    expect(hook.result.current.revealedWordIdx).toEqual([0]);
  });

  it('redo starts again at level 0 with no revealed words (FR-032a)', async () => {
    const { hook } = setup(
      { 'POST /attempts': [json(201, attempt({ id: 'att-2' }))], 'PATCH /attempts/att-2': [noContent()] },
      { status: 'in_progress', initial: attempt({ replaysFull: 14, hintLevel: 4, revealedWordIdx: [1] }) },
    );
    act(() => hook.result.current.skip());
    await settle();
    act(() => hook.result.current.redo());
    expect(hook.result.current.hintLevel).toBe(0);
    expect(hook.result.current.revealedWordIdx).toEqual([]);
    await settle();
  });
});

function setupWith(grading: typeof defaultGradingConfig) {
  const fetch = mockBackend({
    'POST /sessions': [json(201, { id: 'ses-1' })],
    'POST /attempts': [json(201, attempt())],
    'PATCH /attempts/att-1': [noContent()],
  });
  const api = createApiClient({ fetch });
  api.setAccessToken('tok');
  const hook = renderHook(() => {
    const session = useLessonSession(api, 'vid-1');
    return useAttempt({
      api,
      segment,
      status: 'none',
      initial: null,
      ensureSession: session.ensureSession,
      grading,
      onStatusChange: vi.fn(),
    });
  });
  return { fetch, hook };
}

describe('useAttempt — wrong checks unlock hints too (#20261223-102117)', () => {
  /** First play (not counted) and `n` replays. */
  async function replays(hook: ReturnType<typeof setup>['hook'], n: number) {
    act(() => void hook.result.current.registerPlay('full'));
    await settle();
    for (let k = 0; k < n; k++) act(() => void hook.result.current.registerPlay('full'));
  }
  const wrong = (hook: ReturnType<typeof setup>['hook']) => {
    let outcome = '';
    act(() => {
      outcome = hook.result.current.check('I am 21');
    });
    return outcome;
  };

  it('opens level 1 at the 3rd play (2 replays)', async () => {
    const { hook } = setup({});
    await replays(hook, 1);
    expect(hook.result.current.hintLevel).toBe(0);
    act(() => void hook.result.current.registerPlay('full'));
    expect(hook.result.current.hintLevel).toBe(1);
  });

  it('opens level 1 after 2 wrong checks and says a level opened', async () => {
    const { fetch, hook } = setup({});
    await replays(hook, 0);
    expect(wrong(hook)).toBe('incorrect');
    expect(hook.result.current.hintLevel).toBe(0);
    expect(wrong(hook)).toBe('hint');
    expect(hook.result.current.hintLevel).toBe(1);
    await settle(SAVE_INTERVAL_MS);
    const last = bodyOf(calls(fetch, 'PATCH', '/attempts/att-1').at(-1));
    expect(last).toMatchObject({ submits: 2, hintLevel: 1, replaysFull: 0 });
    expect((last.hintsUsed as { level?: number }[]).map((u) => u.level)).toEqual([1]);
  });

  it('does not add replays and wrong checks together', async () => {
    const { hook } = setup({});
    await replays(hook, 1);
    wrong(hook);
    expect(hook.result.current.hintLevel).toBe(0);
  });

  it('takes the higher of the two levels', async () => {
    const { hook } = setup({});
    await replays(hook, 2);
    for (let k = 0; k < 4; k++) wrong(hook);
    expect(hook.result.current.hintLevel).toBe(2);
  });

  it('counts the saved wrong checks of a resumed attempt', () => {
    const { hook } = setup({}, { status: 'in_progress', initial: attempt({ submits: 4, hintLevel: 0 }) });
    expect(hook.result.current.hintLevel).toBe(2);
  });
});

describe('useAttempt — timeline version (spec 005 US6, FR-032)', () => {
  const updated = () => codedProblem(409, 'lesson_updated', { timelineVersion: 4 });

  it('sends timelineVersion with the create, progress and finish calls', async () => {
    const { fetch, hook } = setup({}, { timelineVersion: 3 });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts')[0])).toEqual({
      sessionId: 'ses-1',
      segmentId: 'seg-1',
      timelineVersion: 3,
    });
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    expect(bodyOf(calls(fetch, 'PATCH', '/attempts/att-1')[0])).toMatchObject({ timelineVersion: 3, replaysFull: 1 });
    act(() => {
      hook.result.current.check('I am 20.');
    });
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts/att-1/finish')[0])).toMatchObject({
      outcome: 'completed',
      timelineVersion: 3,
    });
  });

  it('sends no timelineVersion when the lesson has none (older api)', async () => {
    const { fetch, hook } = setup({}, { timelineVersion: null });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    expect(bodyOf(calls(fetch, 'POST', '/attempts')[0])).toEqual({ sessionId: 'ses-1', segmentId: 'seg-1' });
  });

  it('on 409 lesson_updated when creating, tells the page once and does not retry the session', async () => {
    const { fetch, hook, onLessonUpdated, onNotFound } = setup(
      { 'POST /attempts': [updated()] },
      { timelineVersion: 3 },
    );
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    expect(onLessonUpdated).toHaveBeenCalledTimes(1);
    expect(onNotFound).not.toHaveBeenCalled();
    expect(calls(fetch, 'POST', '/sessions')).toHaveLength(1);
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(1);
    expect(hook.result.current.saveError).toBeNull();
    // nothing more is sent
    act(() => hook.result.current.registerPlay('full'));
    act(() => hook.result.current.retrySave());
    await settle(SAVE_INTERVAL_MS);
    expect(calls(fetch, 'POST', '/attempts')).toHaveLength(1);
    expect(onLessonUpdated).toHaveBeenCalledTimes(1);
  });

  it('on 409 lesson_updated when saving progress, stops saving and tells the page', async () => {
    const { fetch, hook, onLessonUpdated } = setup({ 'PATCH /attempts/att-1': [updated()] }, { timelineVersion: 3 });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    expect(onLessonUpdated).toHaveBeenCalledTimes(1);
    expect(hook.result.current.saveError).toBeNull();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS * 2);
    expect(calls(fetch, 'PATCH', '/attempts/att-1')).toHaveLength(1);
  });

  it('on 409 lesson_updated when finishing, shows no save error and tells the page', async () => {
    const { hook, onLessonUpdated } = setup({ 'POST /attempts/att-1/finish': [updated()] }, { timelineVersion: 3 });
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.skip());
    await settle();
    expect(onLessonUpdated).toHaveBeenCalledTimes(1);
    expect(hook.result.current.saveError).toBeNull();
  });

  it('keeps the old 409 meaning (finished elsewhere) for other codes', async () => {
    const { hook, onLessonUpdated } = setup(
      { 'PATCH /attempts/att-1': [codedProblem(409, 'attempt_finished')] },
      { timelineVersion: 3 },
    );
    act(() => hook.result.current.registerPlay('full'));
    await settle();
    act(() => hook.result.current.registerPlay('full'));
    await settle(SAVE_INTERVAL_MS);
    expect(onLessonUpdated).not.toHaveBeenCalled();
    expect(hook.result.current.saveError).toBeNull();
  });
});

describe('useLessonProgress (spec 005 FR-032)', () => {
  function progressSetup(response: Response, timelineVersion: number | null) {
    const fetch = mockBackend({ 'PUT /progress/vid-1': [response] });
    const api = createApiClient({ fetch });
    api.setAccessToken('tok');
    const onNotFound = vi.fn();
    const onLessonUpdated = vi.fn();
    const hook = renderHook(() => useLessonProgress(api, 'vid-1', onNotFound, timelineVersion, onLessonUpdated));
    return { fetch, hook, onNotFound, onLessonUpdated };
  }

  it('sends timelineVersion with the position', async () => {
    const { fetch, hook } = progressSetup(noContent(), 2);
    act(() => hook.result.current.saveCurrent(5));
    await settle();
    expect(bodyOf(calls(fetch, 'PUT', '/progress/vid-1')[0])).toEqual({ currentSegmentIdx: 5, timelineVersion: 2 });
    expect(hook.result.current.progressError).toBeNull();
  });

  it('on 409 lesson_updated tells the page instead of showing a save error', async () => {
    const { hook, onLessonUpdated, onNotFound } = progressSetup(
      codedProblem(409, 'lesson_updated', { timelineVersion: 3 }),
      2,
    );
    act(() => hook.result.current.saveCurrent(5));
    await settle();
    expect(onLessonUpdated).toHaveBeenCalledTimes(1);
    expect(onNotFound).not.toHaveBeenCalled();
    expect(hook.result.current.progressError).toBeNull();
  });
});
