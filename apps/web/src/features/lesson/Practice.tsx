import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { GradingConfig } from '@dictation/grading';
import type { ApiClient, AttemptProgress } from '../../api';
import type { PlayerController } from '../../player/player-controller';
import { expectedText, isDone } from './lessonModel';
import type { Segment, SegmentStatus } from './lessonModel';
import { CorrectAnswerForm, ReportForm } from './SentenceActions';
import { shortcutFor, targetKind } from './shortcuts';
import type { ShortcutAction } from './shortcuts';
import { TimeBar } from './TimeBar';
import type { RelativeRange } from './TimeBar';
import { useAttempt } from './useAttempt';
import styles from './lesson.module.css';

/** "Nghe chậm" speed (prototype v6.2); the lowest offered speed when 0.75x is not available. */
export const SLOW_RATE = 0.75;

/**
 * Colour of the replay number per unlocked hint level (H-02): green → light yellow → yellow →
 * dark yellow → red, darkened for the light theme. The hint ladder (US3) changes the level.
 */
export const REPLAY_LEVEL_COLORS = ['#15803d', '#a16207', '#b45309', '#c2410c', '#b91c1c'] as const;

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
  player: PracticePlayer;
  rate: number;
  onRateChange(rate: number): void;
  videoHidden: boolean;
  onToggleVideo(): void;
  onStatusChange(segmentId: string, status: SegmentStatus): void;
  onLessonCompleted(): void;
  onScoreChange(segmentId: string, score: number | null): void;
  onGo(index: number): void;
  onSegmentUpdated(segment: Segment): void;
}

type Notice = 'empty' | 'incorrect' | null;
type Panel = 'correct' | 'report' | null;

const round1 = (v: number) => Math.round(v * 10) / 10;
const speedLabel = (s: number) => `${s}x`;

/** The answer with low-confidence words faded (F-17); indexes refer to the recognised text. */
function AnswerText({ segment }: { segment: Segment }) {
  if (segment.editedText !== null || segment.lowConfidenceWordIdx.length === 0) {
    return <p className={styles.sentence}>{expectedText(segment)}</p>;
  }
  const low = new Set(segment.lowConfidenceWordIdx);
  const words = segment.text.split(/\s+/).filter(Boolean);
  return (
    <>
      <p className={styles.sentence}>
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
  const { api, segment, index, total, player, rate, grading } = props;
  const answerId = useId();
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [stale, setStale] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [message, setMessage] = useState<string | null>(null);
  const duration = Math.max(0, segment.end - segment.start);
  const [range, setRange] = useState<RelativeRange>({ from: 0, to: round1(duration) });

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
  });
  const done = isDone(attempt.status);
  const isLast = index >= total - 1;
  const slowRate = player.speeds.includes(SLOW_RATE) ? SLOW_RATE : Math.min(...player.speeds);
  const canPlay = player.ready && player.controller !== null;

  // Focus follows the task: the input while practising, the "next" button once finished.
  useEffect(() => {
    if (done) mainRef.current?.focus();
    else answerRef.current?.focus();
  }, [done]);

  function play(kind: 'full' | 'slow') {
    if (!player.controller) return;
    player.controller.playSentence(segment, kind === 'slow' ? slowRate : rate);
    attempt.registerPlay(kind);
  }

  function playRange() {
    if (!player.controller) return;
    const played = player.controller.playRange(
      segment,
      { fromS: segment.start + range.from, toS: segment.start + range.to },
      rate,
    );
    attempt.registerRangePlay(played);
  }

  function enter() {
    if (done) {
      if (!isLast) props.onGo(index + 1);
      return;
    }
    const outcome = attempt.check(text);
    if (outcome === 'empty') setNotice('empty');
    else if (outcome === 'incorrect') {
      setNotice('incorrect');
      setStale(false);
    } else setNotice(null);
  }

  function redo() {
    attempt.redo();
    setText('');
    setNotice(null);
    setPanel(null);
    setMessage(null);
  }

  const runShortcut = useEffectEvent((action: ShortcutAction) => {
    switch (action) {
      case 'replay':
        play('full');
        break;
      case 'replaySlow':
        play('slow');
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
    }
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = shortcutFor(e, targetKind(e.target instanceof Element ? e.target : null));
      if (!action) return;
      e.preventDefault();
      runShortcut(action);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const counts = (
    <p className={styles.counts} data-testid="attempt-counts">
      nghe lại{' '}
      <b style={{ color: REPLAY_LEVEL_COLORS[Math.min(4, Math.max(0, attempt.hintLevel))] }}>
        {attempt.replaysFull}
      </b>{' '}
      lần / kiểm tra <b>{attempt.submits}</b> lần
    </p>
  );

  return (
    <section className={styles.practice} aria-labelledby={`${answerId}-title`}>
      <div className={styles.controls}>
        <h2 id={`${answerId}-title`} className={styles.position}>
          Câu {index + 1} / {total}
        </h2>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.pill}
          onClick={() => props.onGo(index - 1)}
          disabled={index === 0}
        >
          ↑ Câu trước
        </button>
        <button type="button" className={styles.pill} onClick={() => props.onGo(index + 1)} disabled={isLast}>
          ↓ Câu sau
        </button>
      </div>

      <div className={styles.controls}>
        <button
          type="button"
          className={`${styles.play} ${player.playing ? styles.playing : ''}`}
          aria-label="Nghe lại câu"
          title="Nghe lại câu (Tab)"
          aria-keyshortcuts="Tab"
          disabled={!canPlay}
          onClick={() => {
            play('full');
            if (!done) answerRef.current?.focus();
          }}
        >
          ▶
        </button>
        <button
          type="button"
          className={styles.pill}
          title="Nghe chậm (Shift+Tab)"
          aria-keyshortcuts="Shift+Tab"
          disabled={!canPlay}
          onClick={() => {
            play('slow');
            if (!done) answerRef.current?.focus();
          }}
        >
          Nghe chậm {speedLabel(slowRate)}
        </button>
        <label className={styles.speed}>
          Tốc độ
          <select value={String(rate)} onChange={(e) => props.onRateChange(Number(e.target.value))}>
            {player.speeds.map((s) => (
              <option key={s} value={String(s)}>
                {speedLabel(s)}
              </option>
            ))}
          </select>
        </label>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.pill}
          aria-pressed={props.videoHidden}
          onClick={props.onToggleVideo}
        >
          Ẩn video
        </button>
      </div>

      <TimeBar
        duration={duration}
        range={range}
        minLength={props.minRangeS}
        onChange={setRange}
        onPlay={playRange}
        disabled={!canPlay}
      />

      <div className={styles.hintRow}>
        {/* Proper-noun chips and the hint panel are added by the hint ladder (US3). */}
        <span className={styles.spacer} />
        {counts}
      </div>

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
          disabled={done || attempt.loading}
          placeholder="Nhập những gì bạn nghe được… (Enter: kiểm tra · Tab: nghe lại · Esc: rời ô nhập)"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          aria-keyshortcuts="Enter Tab Shift+Tab"
          onChange={(e) => {
            setText(e.target.value);
            if (notice === 'incorrect') setStale(true);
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
          Báo lỗi
        </button>
        <span className={styles.spacer} />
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
        {!done && (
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
              <button
                type="button"
                className={styles.pill}
                aria-expanded={panel === 'correct'}
                onClick={() => setPanel(panel === 'correct' ? null : 'correct')}
              >
                Sửa đáp án
              </button>
            </div>
          </div>
        )}
      </div>

      {panel === 'correct' && done && (
        <CorrectAnswerForm
          api={api}
          segment={segment}
          onSaved={(s) => {
            props.onSegmentUpdated(s);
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
