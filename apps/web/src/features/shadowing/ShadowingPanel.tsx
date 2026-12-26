// The Shadowing tab of a lesson (spec 008, contracts/ui.md): play the lesson, speak along, keep the
// recording on this device. Nothing is uploaded and nothing is scored.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Quiz } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { Modal } from '../../app/Modal';
import { DEFAULT_PLAYER_CONFIG } from '../../player/player-controller';
import { usePlayer } from '../../player/usePlayer';
import type { PlayerSource } from '../../player/usePlayer';
import { lessonQuery } from '../lesson/DictationPanel';
import { expectedText, toLessonData } from '../lesson/lessonModel';
import { PlayerFrame } from '../lesson/PlayerFrame';
import { clock } from '../quiz/quizText';
import { recordingStore } from './deviceStore';
import type { RecordingMeta } from './recordingStore';
import type { Notice, SessionState } from './session';
import { useShadowingSession } from './useShadowingSession';
import styles from './shadowing.module.css';

const HEADPHONES_HINT = 'Nên đeo tai nghe để kết quả chính xác hơn';

const noticeText = (notice: Notice, maxMinutes: number) =>
  ({
    mic_refused: 'Không dùng được micro. Hãy cho phép micro trong trình duyệt rồi thử lại.',
    no_mic: 'Không tìm thấy micro.',
    unsupported: 'Trình duyệt này không ghi âm được. Hãy dùng Chrome, Edge, Firefox hoặc Safari bản mới.',
    busy: 'Đang có một bản ghi ở tab khác.',
    full: 'Bộ nhớ trình duyệt đã đầy. Phần đã ghi vẫn được giữ.',
    limit: `Đã đủ ${maxMinutes} phút. Bản ghi đã được lưu.`,
    failed: 'Không lưu được bản ghi trên trình duyệt này.',
  })[notice];

function statusText({ phase, pausedBy }: SessionState): string {
  if (phase === 'starting') return 'Đang chờ video…';
  if (phase === 'recording') return '● Đang ghi';
  if (phase === 'paused') return pausedBy === 'learner' ? '❚❚ Đã tạm dừng' : '❚❚ Đang chờ video…';
  if (phase === 'saving') return 'Đang lưu…';
  return '';
}

interface ShadowingPanelProps {
  lesson: Quiz['lesson'];
  /** False while another tab is shown: a running take pauses. */
  active: boolean;
}

export function ShadowingPanel({ lesson, active }: ShadowingPanelProps) {
  const { videoId, youtubeId, durationS, title } = lesson;
  // Before `usePlayer`: see `useShadowingSession`.
  const { session, state, maxMinutes, canRecord } = useShadowingSession(videoId);
  const isAudio = lesson.source === 'audio';
  const source: PlayerSource | null = isAudio
    ? { kind: 'audio', videoId }
    : youtubeId
      ? { kind: 'youtube', youtubeId }
      : null;
  const { attachHost, ...player } = usePlayer(source, DEFAULT_PLAYER_CONFIG);
  const [startS, setStartS] = useState(0);
  const [rate, setRate] = useState(1);
  const [showTranscript, setShowTranscript] = useState(false);
  const [confirm, setConfirm] = useState<'replace' | 'delete' | null>(null);

  const { phase, pausedBy, saved, notice } = state;
  const open = phase !== 'idle';

  // A pause or a play made on the video itself pauses and resumes the recording too.
  useEffect(() => {
    session.playerPlaying(player.playing);
  }, [session, player.playing]);

  useEffect(() => {
    if (active) return;
    if (session.getState().phase === 'starting') void session.stop();
    else session.pause();
  }, [session, active]);

  const record = () => {
    setConfirm(null);
    if (player.controller) void session.start(player.controller, startS, rate);
  };
  const changeRate = (next: number) => {
    setRate(next);
    session.setRate(next);
  };
  const canStart = canRecord && state.loaded && player.status === 'ready' && player.controller !== null;

  return (
    <div className={styles.shadowing}>
      <div className={styles.media}>
        <PlayerFrame
          attachHost={attachHost}
          status={player.status}
          isAudio={isAudio}
          title={title ?? 'Bài học'}
          captionCover={null}
          messagesBelow
        />
        <p className={styles.hint}>{HEADPHONES_HINT}</p>

        <label className={styles.start}>
          <span>Bắt đầu từ {clock(startS)}</span>
          <input
            type="range"
            aria-label="Vị trí bắt đầu"
            aria-valuetext={clock(startS)}
            min={0}
            max={Math.max(0, Math.floor(durationS))}
            step={1}
            value={startS}
            disabled={open}
            onChange={(e) => setStartS(Number(e.target.value))}
          />
        </label>

        <div className={styles.row}>
          <label className={styles.speed}>
            Tốc độ
            <select
              value={rate}
              // While recording the speed stays: it can change before and during a pause.
              disabled={phase === 'recording' || phase === 'saving'}
              onChange={(e) => changeRate(Number(e.target.value))}
            >
              {player.speeds.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>
          </label>

          {!open && !saved && (
            <button type="button" className="btn" disabled={!canStart} onClick={record}>
              Ghi
            </button>
          )}
          {phase === 'recording' && (
            <button type="button" className="btn btn-secondary" onClick={() => session.pause()}>
              Tạm dừng
            </button>
          )}
          {phase === 'paused' && pausedBy === 'learner' && (
            <button type="button" className="btn" onClick={() => session.resume()}>
              Tiếp tục
            </button>
          )}
          {(phase === 'starting' || (phase === 'paused' && pausedBy === 'video')) && (
            <button type="button" className="btn btn-secondary" onClick={() => session.retry()}>
              Phát video
            </button>
          )}
          {open && phase !== 'saving' && (
            <button type="button" className="btn btn-danger" onClick={() => void session.stop()}>
              Dừng
            </button>
          )}
        </div>

        <p className={styles.status} aria-live="polite">
          <span>{statusText(state)}</span>
          {open && phase !== 'starting' && (
            <span>
              {clock(state.recordedMs / 1000)} / {clock(maxMinutes * 60)}
            </span>
          )}
        </p>

        {notice && (
          <p role="alert" className={notice === 'limit' ? 'alert-info' : 'alert-error'}>
            {noticeText(notice, maxMinutes)}
          </p>
        )}

        {!open && saved && (
          <SavedRecording
            saved={saved}
            canStart={canStart}
            onReplace={() => setConfirm('replace')}
            onDelete={() => setConfirm('delete')}
          />
        )}
      </div>

      <div className={styles.content}>
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={showTranscript}
          onClick={() => setShowTranscript((v) => !v)}
        >
          {showTranscript ? 'Ẩn transcript' : 'Hiện transcript'}
        </button>
        {showTranscript && <Transcript videoId={videoId} positionS={open ? state.positionS : null} />}
      </div>

      {confirm && (
        <Modal title={confirm === 'replace' ? 'Ghi lại' : 'Xóa bản ghi'} onClose={() => setConfirm(null)}>
          <p>
            {confirm === 'replace'
              ? 'Ghi lại? Bản ghi cũ của bài này sẽ bị thay.'
              : 'Xóa bản ghi này? Không khôi phục được.'}
          </p>
          <div className={styles.row}>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              Không
            </button>
            {confirm === 'replace' ? (
              <button type="button" className="btn" onClick={record}>
                Ghi lại
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setConfirm(null);
                  void session.remove();
                }}
              >
                Xóa
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

interface SavedRecordingProps {
  saved: RecordingMeta;
  canStart: boolean;
  onReplace(): void;
  onDelete(): void;
}

function SavedRecording({ saved, canStart, onReplace, onDelete }: SavedRecordingProps) {
  const [audio, setAudio] = useState<{ id: string; url: string } | null>(null);
  const { recordingId, mimeType } = saved;

  useEffect(() => {
    let gone = false;
    let url: string | null = null;
    recordingStore
      .parts(saved)
      .then((parts) => {
        if (gone) return;
        url = URL.createObjectURL(new Blob(parts, { type: mimeType }));
        setAudio({ id: recordingId, url });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [saved, recordingId, mimeType]);

  return (
    <section className={styles.saved} aria-label="Bản ghi">
      <p>
        Bản ghi dài {clock(saved.recordedMs / 1000)} · đoạn {clock(saved.startS)}–{clock(saved.endS)}
      </p>
      {audio?.id === recordingId && <audio controls src={audio.url} />}
      <div className={styles.row}>
        <button type="button" className="btn" disabled={!canStart} onClick={onReplace}>
          Ghi lại
        </button>
        <button type="button" className="btn btn-secondary" onClick={onDelete}>
          Xóa
        </button>
      </div>
    </section>
  );
}

/** The lesson's sentences, read only when asked for; the sentence being played is marked. */
function Transcript({ videoId, positionS }: { videoId: string; positionS: number | null }) {
  const api = useApi();
  const lesson = useQuery(lessonQuery(api, videoId));
  const current = useRef<HTMLLIElement>(null);
  const segments = lesson.data ? toLessonData(lesson.data, videoId).segments : [];
  const currentIdx = positionS === null ? -1 : segments.filter((s) => s.start <= positionS).length - 1;

  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest' });
  }, [currentIdx]);

  if (lesson.isPending) {
    return (
      <p role="status" className="page-status">
        Đang tải transcript…
      </p>
    );
  }
  if (lesson.isError) {
    return (
      <p role="alert" className="alert-error">
        Không tải được transcript.
      </p>
    );
  }
  return (
    <ol className={styles.transcript} aria-label="Transcript">
      {segments.map((segment, i) => (
        <li
          key={segment.id}
          ref={i === currentIdx ? current : undefined}
          aria-current={i === currentIdx ? 'true' : undefined}
        >
          {expectedText(segment)}
        </li>
      ))}
    </ol>
  );
}
