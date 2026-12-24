import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { checkAnswer } from '@dictation/grading';
import type { GradingConfig } from '@dictation/grading';
import type { ApiClient, AttemptProgress, VocabItem } from '../../api';
import type { PlayerController } from '../../player/player-controller';
import { expectedText, isDone } from './lessonModel';
import type { Segment, SegmentStatus } from './lessonModel';
import { HintPanel, HintRow, toHintLevel } from './HintPanel';
import { FullRangeIcon, HideVideoIcon, NextIcon, PlayIcon, PlaySecondaryIcon, PreviousIcon } from './Icons';
import { CorrectAnswerForm, ReportForm } from './SentenceActions';
import { shortcutFor, targetKind } from './shortcuts';
import type { ShortcutAction } from './shortcuts';
import { TimeBar, rangeForSlot } from './TimeBar';
import type { RelativeRange } from './TimeBar';
import { useAttempt } from './useAttempt';
import { SENTENCE_ATTR } from './VocabPanel';
import styles from './lesson.module.css';

/** Default secondary speed (prototype v6.2 "Nghe chậm"); the lowest offered speed when 0.75x is not available. */
export const SLOW_RATE = 0.75;

/** After a correct answer moves to the next sentence, it plays by itself after this delay (#20261210-104042). */
export const AUTO_PLAY_DELAY_MS = 1000;

/** How long "Đã mở thêm gợi ý" stays on screen after a level unlocks (H-02). */
export const UNLOCK_MESSAGE_MS = 4000;

export interface PracticePlayer {
  controller: PlayerController | null;
  ready: boolean;
  playing: boolean;
  speeds: number[];
}

interface PracticeProps {
  api: ApiClient;
  segment: Segment;
  index: number;
  total: number;
  initialStatus: SegmentStatus;
  initialAttempt: AttemptProgress | null;
  /** Saved score of the finished sentence (shown after reload). */
  initialScore: number | null;
  ensureSession(): Promise<string>;
  resetSession(): void;
  grading: GradingConfig;
  minRangeS: number;
  /** End of the previous sentence and start of the next one: they limit the padding (#20261211-165505). */
  prevEnd?: number;
  nextStart?: number;
  player: PracticePlayer;
  /** Primary speed: play button and Tab. */
  rate: number;
  onRateChange(rate: number): void;
  /** Secondary speed: second play button and Shift+Tab (#20261210-104042). */
  rate2: number;
  onRate2Change(rate: number): void;
  videoHidden: boolean;
  onToggleVideo(): void;
  onStatusChange(segmentId: string, status: SegmentStatus): void;
  onLessonCompleted(): void;
  onScoreChange(segmentId: string, score: number | null): void;
  onGo(index: number): void;
  /** A correct answer was saved: move to the next sentence and play it (#20261210-104042). */
  onCorrectNext(index: number, score: number | null): void;
  /** Play this sentence by itself after `AUTO_PLAY_DELAY_MS` (it was reached by a correct answer). */
  autoPlay: boolean;
  /** "Câu n chính xác · x điểm" of the sentence just finished, shown until the learner acts. */
  arrivalNote: string | null;
  onSegmentUpdated(segment: Segment, vocab: VocabItem[]): void;
  /** False on library lessons: no "Sửa đáp án", a read-only hint instead (spec 004 FR-030a). */
  canCorrect?: boolean;
  /** An attempt call got 404: the lesson was removed (spec 004 US5). */
  onRemoved?(): void;
  /** `Lesson.timelineVersion`, sent with attempt calls (spec 005 FR-032). */
  timelineVersion?: number | null;
  /** An attempt call got `409 lesson_updated`: the page reloads the lesson (spec 005 FR-032). */
  onLessonUpdated?(): void;
  /**
   * False while dictation is kept but not shown (the quiz tab, spec 007 FR-033): no document
   * shortcuts, no focus, no auto-play, and playback is stopped.
   */
  active?: boolean;
}

/** ui-text `library.readOnly`. */
export const LIBRARY_READ_ONLY = 'Không sửa được câu trong bài thư viện. Hãy dùng "Báo đáp án sai".';

type Notice = 'empty' | 'incorrect' | null;
type Panel = 'correct' | 'report' | null;

const round1 = (v: number) => Math.round(v * 10) / 10;
const speedLabel = (s: number) => `${s}x`;

/** The answer with low-confidence words faded (F-17); indexes refer to the recognised text. */
function AnswerText({ segment }: { segment: Segment }) {
  if (segment.editedText !== null || segment.lowConfidenceWordIdx.length === 0) {
    return (
      <p className={styles.sentence} {...{ [SENTENCE_ATTR]: segment.id }}>
        {expectedText(segment)}
      </p>
    );
  }
  const low = new Set(segment.lowConfidenceWordIdx);
  const words = segment.text.split(/\s+/).filter(Boolean);
  return (
    <>
      <p className={styles.sentence} {...{ [SENTENCE_ATTR]: segment.id }}>
        {words.map((w, i) => (
          <span key={i}>
            {i > 0 && ' '}
            {low.has(i) ? (
              <span className={styles.lowConfidence} title="Máy nhận dạng từ này chưa chắc chắn">
                {w}
              </span>
            ) : (
              w
            )}
          </span>
        ))}
      </p>
      <p className="hint">Từ in mờ: máy nhận dạng chưa chắc chắn.</p>
    </>
  );
}

/** One sentence: playback controls, time bar, counter, free-typing input and result (US2). */
export function Practice(props: PracticeProps) {
  const { api, segment, index, total, player, rate, rate2, grading } = props;
  const canCorrect = props.canCorrect ?? true;
  const active = props.active ?? true;
  const answerId = useId();
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [stale, setStale] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [message, setMessage] = useState<string | null>(null);
  const duration = Math.max(0, segment.end - segment.start);
  const span = { start: segment.start, end: segment.end, prevEnd: props.prevEnd, nextStart: props.nextStart };
  const [range, setRange] = useState<RelativeRange>({ from: 0, to: round1(duration) });
  /** Text the hint panel is computed from: set on Enter and when a level unlocks (H-04). */
  const [hintText, setHintText] = useState('');
  const [unlocked, setUnlocked] = useState(0);

  const attempt = useAttempt({
    api,
    segment,
    status: props.initialStatus,
    initial: props.initialAttempt,
    initialScore: props.initialScore,
    ensureSession: props.ensureSession,
    resetSession: props.resetSession,
    grading,
    onStatusChange: props.onStatusChange,
    onLessonCompleted: props.onLessonCompleted,
    onScoreChange: props.onScoreChange,
    onNotFound: props.onRemoved,
    timelineVersion: props.timelineVersion,
    onLessonUpdated: props.onLessonUpdated,
  });
  const done = isDone(attempt.status);
  const isLast = index >= total - 1;
  const canPlay = player.ready && player.controller !== null;
  /** Range mode: a narrowed range is what play, Tab and Shift+Tab play (#20261210-104042). */
  const rangeNarrowed = range.from > 0 || range.to < round1(duration);
  const level = toHintLevel(attempt.hintLevel);
  const expected = expectedText(segment);
  const hints = useMemo(
    () =>
      level >= 1
        ? checkAnswer({
            expected,
            typed: hintText,
            hintLevel: level,
            revealedWordIdx: attempt.revealedWordIdx,
            config: grading,
          })
        : null,
    [level, expected, hintText, attempt.revealedWordIdx, grading],
  );

  // "Đã mở thêm gợi ý" is shown for a few seconds after a level unlocks.
  useEffect(() => {
    if (unlocked === 0) return;
    const t = setTimeout(() => setUnlocked(0), UNLOCK_MESSAGE_MS);
    return () => clearTimeout(t);
  }, [unlocked]);

  // Answered correctly here: the result stays until the learner moves on (#20261223-105847), and
  // that move plays the next sentence. Not for skip, "show answer" or a sentence finished earlier.
  const justCorrect = useRef(false);

  // Reached by a correct answer: play once, after a short pause.
  const autoPlayed = useRef(false);
  const playFirst = useEffectEvent(() => play('full'));
  useEffect(() => {
    if (!active || !props.autoPlay || !canPlay || autoPlayed.current) return;
    const t = setTimeout(() => {
      if (!autoPlayed.current) playFirst();
    }, AUTO_PLAY_DELAY_MS);
    return () => clearTimeout(t);
  }, [active, props.autoPlay, canPlay]);

  useEffect(() => {
    if (!active) player.controller?.stop();
  }, [active, player.controller]);

  // Focus follows the task: the input while practising, the "next" button once finished.
  useEffect(() => {
    if (!active) return;
    if (done) mainRef.current?.focus();
    else answerRef.current?.focus();
  }, [done, active]);

  function play(kind: 'full' | 'slow') {
    if (!player.controller) return;
    // A play by the learner before the pause ends replaces the automatic one.
    autoPlayed.current = true;
    const speed = kind === 'slow' ? rate2 : rate;
    if (rangeNarrowed) {
      playRange(speed);
      return;
    }
    player.controller.playSentence(span, speed);
    const before = attempt.hintLevel;
    if (attempt.registerPlay(kind) > before) {
      // New level: the panel is computed from the current text at once (H-04).
      setHintText(text);
      setStale(false);
      setUnlocked((n) => n + 1);
    }
  }

  function reveal(wordIdx: number) {
    attempt.revealWord(wordIdx);
    answerRef.current?.focus();
  }

  function playRange(speed = rate, chosen: RelativeRange = range) {
    if (!player.controller) return;
    const played = player.controller.playRange(
      span,
      { fromS: segment.start + chosen.from, toS: segment.start + chosen.to },
      speed,
    );
    attempt.registerRangePlay(played);
  }

  function enter() {
    if (done) {
      if (isLast) return;
      if (justCorrect.current) props.onCorrectNext(index + 1, attempt.score);
      else props.onGo(index + 1);
      return;
    }
    const outcome = attempt.check(text);
    if (outcome === 'correct') justCorrect.current = true;
    if (outcome === 'empty') setNotice('empty');
    else if (outcome === 'incorrect' || outcome === 'hint') {
      setNotice('incorrect');
      setHintText(text);
      setStale(false);
      // A wrong check opened a new level (#20261223-102117): "Đã mở thêm gợi ý" as after a replay.
      if (outcome === 'hint') setUnlocked((n) => n + 1);
    } else setNotice(null);
  }

  function redo() {
    attempt.redo();
    justCorrect.current = false;
    setText('');
    setHintText('');
    setStale(false);
    setUnlocked(0);
    setNotice(null);
    setPanel(null);
    setMessage(null);
  }

  const runShortcut = useEffectEvent((action: ShortcutAction) => {
    switch (action) {
      case 'replay':
      case 'replaySlow':
        play(action === 'replay' ? 'full' : 'slow');
        answerRef.current?.focus();
        break;
      case 'replayRange':
        playRange();
        break;
      case 'check':
        enter();
        break;
      case 'previous':
        if (index > 0) props.onGo(index - 1);
        break;
      case 'next':
        if (!isLast) props.onGo(index + 1);
        break;
      case 'leaveAnswer':
        answerRef.current?.blur();
        break;
      case 'resetRange':
        setRange({ from: 0, to: round1(duration) });
        break;
      default: {
        // Alt+1 … Alt+9: pick the 2-second part and play it (#20261223-104558).
        const chosen = rangeForSlot(Number(action.slice('range'.length)), duration, props.minRangeS);
        if (!chosen || !canPlay) break;
        setRange(chosen);
        playRange(rate, chosen);
      }
    }
  });

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = shortcutFor(e, targetKind(e.target instanceof Element ? e.target : null));
      if (!action) return;
      e.preventDefault();
      runShortcut(action);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active]);

  return (
    <section className={styles.practice} aria-labelledby={`${answerId}-title`}>
      <div className={styles.controls}>
        <h2 id={`${answerId}-title`} className={styles.position}>
          Câu {index + 1} / {total}
        </h2>
        <TimeBar
          duration={duration}
          range={range}
          minLength={props.minRangeS}
          onChange={setRange}
          disabled={!canPlay}
        />
        <div role="toolbar" aria-label="Điều khiển phát" className={styles.controlRow}>
          <span className={styles.speedGroup}>
            <button
              type="button"
              className={`${styles.play} ${player.playing ? styles.playing : ''}`}
              aria-label="Nghe lại câu"
              title={rangeNarrowed ? 'Nghe đoạn đã chọn (Tab)' : 'Nghe lại câu (Tab)'}
              aria-keyshortcuts="Tab"
              disabled={!canPlay}
              onClick={() => {
                play('full');
                if (!done) answerRef.current?.focus();
              }}
            >
              <PlayIcon />
            </button>
            <select
              className={styles.speedSelect}
              aria-label="Tốc độ chính"
              title="Tốc độ chính (nút phát, Tab)"
              value={String(rate)}
              onChange={(e) => props.onRateChange(Number(e.target.value))}
            >
              {player.speeds.map((s) => (
                <option key={s} value={String(s)}>
                  {speedLabel(s)}
                </option>
              ))}
            </select>
          </span>
          <span className={styles.speedGroup}>
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Nghe ở tốc độ phụ"
              title={`Nghe ở tốc độ phụ ${speedLabel(rate2)} (Shift+Tab)`}
              aria-keyshortcuts="Shift+Tab"
              disabled={!canPlay}
              onClick={() => {
                play('slow');
                if (!done) answerRef.current?.focus();
              }}
            >
              <PlaySecondaryIcon />
            </button>
            <select
              className={styles.speedSelect}
              aria-label="Tốc độ phụ"
              title="Tốc độ phụ (Shift+Tab)"
              value={String(rate2)}
              onChange={(e) => props.onRate2Change(Number(e.target.value))}
            >
              {player.speeds.map((s) => (
                <option key={s} value={String(s)}>
                  {speedLabel(s)}
                </option>
              ))}
            </select>
          </span>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Câu trước"
            title="Câu trước (Alt+↑)"
            onClick={() => props.onGo(index - 1)}
            disabled={index === 0}
          >
            <PreviousIcon />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Câu sau"
            title="Câu sau (Alt+↓)"
            onClick={() => props.onGo(index + 1)}
            disabled={isLast}
          >
            <NextIcon />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Chọn lại cả câu"
            title={rangeNarrowed ? 'Đang nghe đoạn đã chọn. Bấm để chọn lại cả câu' : 'Đang chọn cả câu'}
            data-active={rangeNarrowed}
            disabled={!rangeNarrowed}
            onClick={() => setRange({ from: 0, to: round1(duration) })}
          >
            <FullRangeIcon />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Ẩn video"
            title="Ẩn video"
            aria-pressed={props.videoHidden}
            onClick={props.onToggleVideo}
          >
            <HideVideoIcon />
          </button>
        </div>
      </div>

      <HintRow
        properNouns={segment.properNouns}
        replays={attempt.replaysFull}
        submits={attempt.submits}
        level={level}
        unlocked={unlocked > 0 && !done}
      />

      <div className={styles.inputWrap}>
        <label htmlFor={answerId} className={styles.visuallyHidden}>
          Câu bạn nghe được
        </label>
        <textarea
          id={answerId}
          ref={answerRef}
          className={styles.answer}
          data-dictation-answer="true"
          value={text}
          disabled={attempt.loading}
          readOnly={done}
          placeholder="Nhập những gì bạn nghe được… (Enter: kiểm tra · Tab: nghe lại · Esc: rời ô nhập)"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          aria-keyshortcuts="Enter Tab Shift+Tab"
          onChange={(e) => {
            setText(e.target.value);
            if (notice === 'incorrect' || (level >= 1 && e.target.value !== hintText)) setStale(true);
            if (notice === 'empty') setNotice(null);
          }}
        />
      </div>

      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.pill}
          aria-expanded={panel === 'report'}
          onClick={() => setPanel(panel === 'report' ? null : 'report')}
        >
          Báo đáp án sai
        </button>
        <span className={styles.spacer} />
        {!done && (
          <button
            type="button"
            className={styles.pill}
            onClick={() => attempt.showFullSentence()}
            disabled={attempt.loading || level < 4}
          >
            Xem cả câu
          </button>
        )}
        {!done && (
          <button
            type="button"
            className={styles.pill}
            onClick={() => attempt.skip()}
            disabled={attempt.loading}
          >
            Bỏ qua
          </button>
        )}
        <button
          type="button"
          ref={mainRef}
          className={`${styles.mainButton} ${done ? styles.next : ''}`}
          aria-keyshortcuts="Enter"
          disabled={done && isLast}
          onClick={enter}
        >
          {done ? (isLast ? 'Đã hết bài' : 'Tiếp theo ⏎') : 'Kiểm tra ⏎'}
        </button>
      </div>

      <div aria-live="polite">
        {attempt.saveError && (
          <p role="alert" className={`alert-error ${styles.saveError}`}>
            {attempt.saveError}{' '}
            <button type="button" className={styles.pill} onClick={() => attempt.retrySave()}>
              Thử lưu lại
            </button>
          </p>
        )}
        {message && (
          <p role="status" className="alert-success">
            {message}
          </p>
        )}
        {!done && hints && (
          <>
            {notice === 'empty' && <p className="hint">Hãy gõ những gì bạn nghe được trước.</p>}
            <HintPanel level={level} result={hints} stale={stale} onReveal={reveal} />
          </>
        )}
        {!done && !hints && (
          <div className={`${styles.feedback} ${stale ? styles.stale : ''}`}>
            {notice === 'incorrect' ? (
              <>
                <p className={styles.fbTitle}>
                  <span aria-hidden="true">⚠️</span>
                  <span>Chưa đúng</span>
                </p>
                <p className="hint">Chưa có gợi ý ở bước này. Nghe lại để tự sửa, gợi ý sẽ mở dần.</p>
              </>
            ) : notice === 'empty' ? (
              <p className="hint">Hãy gõ những gì bạn nghe được trước.</p>
            ) : props.arrivalNote && !text ? (
              <p role="status" aria-label="Kết quả câu trước" className={styles.arrival}>
                ✅ {props.arrivalNote}
              </p>
            ) : (
              <p className="hint">
                {attempt.loading
                  ? 'Đang tải tiến độ của câu này…'
                  : '🎧 Nghe rồi gõ những gì bạn nghe được, Enter để kiểm tra. Gợi ý mở dần theo số lần nghe lại.'}
              </p>
            )}
          </div>
        )}
        {done && (
          <div className={`${styles.feedback} ${styles.success}`} data-testid="sentence-result">
            <p className={styles.fbTitle}>
              <span aria-hidden="true">{attempt.status === 'completed' ? '✅' : '⏭️'}</span>
              <span>
                {attempt.status === 'completed'
                  ? 'Chính xác!'
                  : attempt.status === 'skipped'
                    ? 'Đã bỏ qua'
                    : 'Đã xem đáp án'}
              </span>
              <span className={styles.spacer} />
              {attempt.status === 'completed' && attempt.score !== null && (
                <>
                  <span className={styles.score}>{attempt.score}</span>
                  <span className="hint">điểm</span>
                </>
              )}
            </p>
            <AnswerText segment={segment} />
            {segment.translationVi && (
              <p className={styles.translation}>
                <span className={styles.translationLabel}>Bản dịch máy: </span>
                <span>{segment.translationVi}</span>
              </p>
            )}
            <div className={styles.actions}>
              <button type="button" className={styles.pill} onClick={redo}>
                Làm lại câu này
              </button>
              {canCorrect && (
                <button
                  type="button"
                  className={styles.pill}
                  aria-expanded={panel === 'correct'}
                  onClick={() => setPanel(panel === 'correct' ? null : 'correct')}
                >
                  Sửa đáp án
                </button>
              )}
            </div>
            {!canCorrect && (
              <p className="hint" data-testid="library-read-only">
                {LIBRARY_READ_ONLY}
              </p>
            )}
          </div>
        )}
      </div>

      {panel === 'correct' && done && canCorrect && (
        <CorrectAnswerForm
          api={api}
          segment={segment}
          onSaved={(s, v) => {
            props.onSegmentUpdated(s, v);
            setMessage('Đã lưu đáp án mới.');
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'report' && (
        <ReportForm
          api={api}
          segmentId={segment.id}
          onDone={(m) => {
            setMessage(m);
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      )}
    </section>
  );
}
