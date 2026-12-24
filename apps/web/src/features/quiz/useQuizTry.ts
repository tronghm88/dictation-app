// One quiz try on this page (spec 007 research R5): the server counts listens and keeps answers;
// this hook starts the player in the click and asks the server beside it.
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { problemCode, problemMember, isApiError } from '../../api';
import type { ApiClient, Quiz, QuizAnswers, QuizShortPart, QuizTryResult, QuizTryState } from '../../api';
import type { PlayerController } from '../../player/player-controller';
import { PART_PAD_S, QUIZ_TEXT } from './quizText';

/** The position is sent at least this often (seconds of listening) while a listen plays. */
const SAVE_EVERY_S = 5;

export type QuizPhase = 'before' | 'listening' | 'between' | 'final';

type Session = { kind: 'full'; number: number } | { kind: 'part'; startS: number };

interface Options {
  api: ApiClient;
  quiz: Quiz;
  controller: PlayerController | null;
  playing: boolean;
  /** False while the dictation tab is shown: the listening is paused and stays resumable. */
  active: boolean;
  /** The try no longer matches the server: read the quiz again and start this page afresh. */
  onReload(notice: string): void;
}

export function useQuizTry({ api, quiz, controller, playing, active, onReload }: Options) {
  const { videoId, durationS } = quiz.lesson;
  const { limits } = quiz;

  const [tryState, setTryState] = useState<QuizTryState | null>(quiz.openTry);
  const tryRef = useRef(quiz.openTry);
  const [answers, setAnswers] = useState<QuizAnswers>(quiz.openTry?.answers ?? {});
  const answersRef = useRef(answers);
  const dirtyRef = useRef(false);
  const [session, setSessionState] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [position, setPosition] = useState(quiz.openTry?.positionS ?? 0);
  const positionRef = useRef(quiz.openTry?.positionS ?? 0);
  const sentRef = useRef(quiz.openTry?.positionS ?? 0);
  /** True once the server has counted the listen that is playing. */
  const countedRef = useRef(false);
  const [chosenRate, setRateState] = useState(1);
  /** The speed of later listens and short parts: the learner's, if the settings offer it. */
  const rate = limits.laterSpeeds.includes(chosenRate) ? chosenRate : (limits.laterSpeeds.at(-1) ?? 1);
  const [pending, setPending] = useState(false);
  /** The listen has ended and the server does not know yet. */
  const [ending, setEnding] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [result, setResult] = useState<QuizTryResult | null>(null);

  /** Calls that change the try run one after the other, so an old one never wins. */
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(task);
    chain.current = next.catch(() => undefined);
    return next;
  }, []);

  const setSession = (next: Session | null) => {
    sessionRef.current = next;
    setSessionState(next);
  };

  const apply = (state: QuizTryState) => {
    tryRef.current = state;
    setTryState(state);
  };

  /** The open try; creating one uses no listen. Only called from inside the queue. */
  async function ensureTry(): Promise<QuizTryState> {
    if (tryRef.current) return tryRef.current;
    const state = await api.startQuizTry(videoId);
    // Answers chosen here win over the ones of an already open try.
    answersRef.current = { ...state.answers, ...answersRef.current };
    setAnswers(answersRef.current);
    apply(state);
    return state;
  }

  async function saveAnswers() {
    if (!dirtyRef.current) return;
    const open = await ensureTry();
    dirtyRef.current = false;
    try {
      apply(await api.saveQuizTry(open.id, { answers: answersRef.current }));
      setSaveFailed(false);
    } catch (err) {
      dirtyRef.current = true;
      throw err;
    }
  }

  function reload(notice: string) {
    controller?.stop();
    onReload(notice);
  }

  /** Handles the refusals that change what the page shows; true when the error was one. */
  function refused(err: unknown): boolean {
    const code = problemCode(err);
    const status = isApiError(err) ? err.status : 0;
    if (code === 'try_submitted' && tryRef.current) {
      controller?.stop();
      setSession(null);
      api.getQuizResult(tryRef.current.id).then(setResult, () => reload(QUIZ_TEXT.outOfSync));
    } else if (code === 'video_not_ready') {
      controller?.stop();
      setSession(null);
      setMessage(QUIZ_TEXT.notReady);
    } else if (code === 'quiz_changed' || status === 422) reload(QUIZ_TEXT.changed);
    else if (code === 'listen_limit') reload(QUIZ_TEXT.listenLimit);
    else if (code === 'short_play_limit') reload(QUIZ_TEXT.shortLimit);
    // The page and the server disagree about the try: read it again.
    else if (
      code === 'listen_not_finished' ||
      code === 'short_plays_locked' ||
      code === 'quiz_unavailable' ||
      status === 404
    )
      reload(QUIZ_TEXT.outOfSync);
    else return false;
    return true;
  }

  function choose(questionId: string, option: number) {
    answersRef.current = { ...answersRef.current, [questionId]: option };
    dirtyRef.current = true;
    setAnswers(answersRef.current);
    save();
  }

  function save() {
    enqueue(saveAnswers).catch((err: unknown) => {
      if (!refused(err)) setSaveFailed(true);
    });
  }

  function savePosition() {
    const open = tryRef.current;
    const at = positionRef.current;
    if (!open || !countedRef.current || at <= sentRef.current) return;
    sentRef.current = at;
    enqueue(() => api.saveQuizTry(open.id, { positionS: at }).then(apply)).catch((err: unknown) => {
      // A lost position only means hearing a little again: the next save repeats it.
      if (!refused(err)) sentRef.current = 0;
    });
  }

  function sendEnd() {
    // No position save may follow the end: it would move the resume point of the next listen.
    countedRef.current = false;
    setEnding(true);
    setEndFailed(false);
    enqueue(async () => {
      const open = await ensureTry();
      dirtyRef.current = false;
      apply(await api.saveQuizTry(open.id, { answers: answersRef.current, listenEnded: true }));
      setSaveFailed(false);
      setEnding(false);
    }).catch((err: unknown) => {
      dirtyRef.current = true;
      if (!refused(err)) setEndFailed(true);
    });
  }

  const listenHandlers = {
    onProgress: (at: number) => {
      if (sessionRef.current?.kind !== 'full') return;
      positionRef.current = Math.max(positionRef.current, at);
      setPosition(Math.floor(at));
      if (positionRef.current - sentRef.current >= SAVE_EVERY_S) savePosition();
    },
    onEnded: () => {
      if (sessionRef.current?.kind !== 'full') return;
      setSession(null);
      sendEnd();
    },
  };

  const speedOfListen = (number: number) => (number === 1 ? (limits.fullSpeeds[0] ?? 1) : rate);
  /** A resume never starts at the very end: the media would jump back to its start. */
  const clampResume = (at: number) => (durationS > 2 ? Math.min(at, durationS - 2) : at);

  /** Starts, or goes on with, a listen of the whole lesson. */
  function listen() {
    if (!controller || submittingRef.current || ending) return;
    setMessage(null);
    let from = positionRef.current;
    /** True when this goes on with a listen this page knows; a new one always starts at 0. */
    let resuming = true;
    if (sessionRef.current?.kind === 'full') {
      controller.resume();
    } else {
      const open = tryRef.current;
      const unfinished = !!open && open.listensStarted > open.listensFinished;
      resuming = unfinished;
      const number = unfinished ? open.listensStarted : (open?.listensStarted ?? 0) + 1;
      from = unfinished ? clampResume(Math.max(open.positionS, positionRef.current)) : 0;
      positionRef.current = from;
      if (!unfinished) sentRef.current = 0;
      setPosition(Math.floor(from));
      countedRef.current = unfinished;
      setSession({ kind: 'full', number });
      // Inside the tap: phone browsers allow playback only there.
      controller.playFull(from, speedOfListen(number), listenHandlers);
    }
    // The server is asked before each play; an unfinished listen is not counted again.
    setPending(true);
    enqueue(async () => {
      // The first answers are fixed when listen 2 starts, so they must be there first.
      await saveAnswers();
      const open = await ensureTry();
      const state = await api.startQuizListen(open.id);
      apply(state);
      // The listen may have ended while the call was on its way.
      countedRef.current = sessionRef.current?.kind === 'full';
      // Further on another device: go on from there.
      if (resuming && sessionRef.current?.kind === 'full' && state.positionS > from + 5) {
        positionRef.current = state.positionS;
        sessionRef.current.number = state.listensStarted;
        controller.playFull(clampResume(state.positionS), speedOfListen(state.listensStarted), listenHandlers);
      }
    })
      .catch((err: unknown) => {
        controller.stop();
        setSession(null);
        if (!refused(err)) setMessage(QUIZ_TEXT.playFailed);
      })
      .finally(() => setPending(false));
  }

  function playPart(part: QuizShortPart) {
    if (!controller || pending || submittingRef.current) return;
    setMessage(null);
    setSession({ kind: 'part', startS: part.startS });
    controller.playFull(Math.max(0, part.startS - PART_PAD_S), rate, {
      toS: part.endS + PART_PAD_S,
      onEnded: () => setSession(null),
    });
    setPending(true);
    enqueue(async () => {
      await saveAnswers();
      const open = await ensureTry();
      apply(await api.startQuizShortPlay(open.id, part.startS));
    })
      .catch((err: unknown) => {
        controller.stop();
        setSession(null);
        if (!refused(err)) setMessage(QUIZ_TEXT.playFailed);
      })
      .finally(() => setPending(false));
  }

  function setRate(next: number) {
    setRateState(next);
    const current = sessionRef.current;
    if (current && (current.kind === 'part' || current.number > 1)) controller?.setRate(next);
  }

  /** Resolves the blank questions when the server asks for their confirmation. */
  async function submit(confirmBlank: boolean): Promise<{ blankIds: string[] } | undefined> {
    if (submittingRef.current) return undefined;
    submittingRef.current = true;
    setSubmitting(true);
    setMessage(null);
    controller?.stop();
    setSession(null);
    try {
      setResult(
        await enqueue(async () => {
          await saveAnswers();
          const open = await ensureTry();
          return api.submitQuizTry(open.id, confirmBlank);
        }),
      );
    } catch (err) {
      if (problemCode(err) === 'blank_answers') {
        const ids = problemMember(err, 'questionIds');
        return { blankIds: Array.isArray(ids) ? (ids as string[]) : [] };
      }
      if (!refused(err)) setMessage(QUIZ_TEXT.submitFailed);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
    return undefined;
  }

  // Leaving the tab pauses; the listen stays open and resumable.
  useEffect(() => {
    if (!active) controller?.pause();
  }, [active, controller]);

  // Any pause, also one made on the video, keeps the place.
  const onPaused = useEffectEvent(savePosition);
  useEffect(() => {
    if (!playing) onPaused();
  }, [playing]);

  // Leaving the page: the last position, with a call that outlives it.
  const saveOnLeave = useEffectEvent(() => {
    const open = tryRef.current;
    const at = positionRef.current;
    if (!open || !countedRef.current || at <= sentRef.current) return;
    sentRef.current = at;
    api.saveQuizTry(open.id, { positionS: at }, { keepalive: true }).catch(() => undefined);
  });
  useEffect(() => {
    const leave = () => saveOnLeave();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);

  const started = tryState?.listensStarted ?? 0;
  const finished = tryState?.listensFinished ?? 0;
  // `ending`: the media may end before the server has answered that the listen started.
  const listening = session?.kind === 'full' || ending || started > finished;
  const phase: QuizPhase = listening
    ? 'listening'
    : finished === 0
      ? 'before'
      : finished < limits.listens
        ? 'between'
        : 'final';

  return {
    tryState,
    answers,
    choose,
    result,
    phase,
    /** Number of the listen that runs, else of the next one. */
    listenNumber: session?.kind === 'full' ? session.number : finished + 1,
    session,
    position,
    rate,
    setRate,
    pending,
    ending,
    endFailed,
    retryEnd: sendEnd,
    saveFailed,
    retrySave: save,
    message,
    submitting,
    listen,
    playPart,
    pause: () => controller?.pause(),
    resume: () => controller?.resume(),
    submit,
  };
}

export type QuizTry = ReturnType<typeof useQuizTry>;
