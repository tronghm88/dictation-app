import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TimelineConfig } from '@dictation/timeline';
import { roleQueryKey } from '../../app/role';
import { DEFAULT_PLAYER_CONFIG } from '../../player/player-controller';
import { usePlayer } from '../../player/usePlayer';
import type { PlayerSource } from '../../player/usePlayer';
import { useRegisterSave } from './editorGuard';
import { editorFailure } from './editorApi';
import type { EditorApi, EditorLesson, SegmentReportCore, TimelineSaveResponse } from './editorApi';
import { createEditorState, editorReducer, toDraft, toSaveRequest } from './editorReducer';
import type { EditorAction } from './editorReducer';
import { PLAYER_TEXT, PROBLEM_TEXT, TEXT, conflictText, saveRefused } from './editorText';
import { SentenceList } from './SentenceList';
import { SentencePanel, playSentence } from './SentencePanel';
import type { SentenceEdits } from './SentencePanel';
import { gapNearest, needsReview, problemsByRow, reportsByRow } from './timelineModel';
import lessonStyles from '../lesson/lesson.module.css';
import styles from './editor.module.css';

/** How often the tab asks whether the new translations are ready after a save (FR-028). */
export const PENDING_POLL_MS = 5000;

export interface TimelineTabProps {
  api: EditorApi<SegmentReportCore>;
  videoId: string;
  lesson: EditorLesson;
  /** The tab is shown: shortcuts work only then, and hiding it stops the playback. */
  active?: boolean;
  /** Row to select first (0-based), from `?sentence=N`. */
  initialSentence?: number | null;
  onDirtyChange(dirty: boolean): void;
  /** After a successful save, with the api answer (the page updates its cached lesson). */
  onSaved?(result: TimelineSaveResponse): void;
}

interface ProblemItem {
  index: number | null;
  text: string;
}

type Notice =
  | { kind: 'saved' }
  /** Refused before sending: the list follows the draft's live problems. */
  | { kind: 'refused' }
  /** Refused by the api (`422 invalid_timeline`). */
  | { kind: 'invalid'; items: ProblemItem[] }
  | { kind: 'conflict'; savedBy: string; savedAt: string }
  | { kind: 'error'; text: string };

const formatSavedAt = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
};

function sourceOf(lesson: EditorLesson): PlayerSource | null {
  const v = lesson.video;
  if (v.source === 'audio') return { kind: 'audio', videoId: v.id };
  return v.youtubeId ? { kind: 'youtube', youtubeId: v.youtubeId } : null;
}

/** Keys typed into a field or handled by a focused control are not shortcuts. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.getAttribute('role') === 'slider';
}

/**
 * The Timeline section of the lesson editor (spec 005 US2, FR-014 to FR-026, research R10 layout
 * B): the player at the top, the sentence list on the left and the selected sentence's panel on
 * the right. Every edit is a draft (`editorReducer`) until "Lưu"; the api checks the same rules.
 *
 * Shortcuts: ↑/↓ select, Space play, `[` `]` nudge the start, `{` `}` nudge the end, `S` split at
 * the word gap nearest to the play position, Ctrl+Z / Ctrl+Shift+Z undo / redo.
 */
export function TimelineTab({
  api,
  videoId,
  lesson,
  active = true,
  initialSentence = null,
  onDirtyChange,
  onSaved,
}: TimelineTabProps) {
  const queryClient = useQueryClient();
  const config = lesson.config;
  const [state, dispatch] = useReducer(editorReducer, null, () => {
    const s = createEditorState(
      toDraft(lesson.timeline.sentences),
      lesson.video.durationS ?? Infinity,
      config satisfies TimelineConfig,
    );
    return editorReducer(s, { type: 'select', index: initialSentence ?? (s.sentences.length > 0 ? 0 : null) });
  });
  const [baseVersion, setBaseVersion] = useState(lesson.timeline.version);
  const [reportsById, setReportsById] = useState(
    () => new Map(lesson.timeline.sentences.map((s) => [s.id, s.openReports] as const)),
  );
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [translating, setTranslating] = useState(false);

  const source = useMemo(() => sourceOf(lesson), [lesson]);
  const { attachHost, ...playerState } = usePlayer(source, DEFAULT_PLAYER_CONFIG);
  const player = useMemo(
    () => ({ controller: playerState.controller, ready: playerState.status === 'ready', playing: playerState.playing }),
    [playerState.controller, playerState.status, playerState.playing],
  );
  const playerText = PLAYER_TEXT[lesson.video.source];

  useEffect(() => onDirtyChange(state.dirty), [state.dirty, onDirtyChange]);

  // Playback follows the selected sentence: a new selection stops what plays.
  const controller = player.controller;
  useEffect(() => {
    controller?.stop();
  }, [state.selected, controller, active]);

  const { sentences, flags, selected } = state;
  const reports = useMemo(() => reportsByRow(sentences, reportsById), [sentences, reportsById]);
  const rowProblems = useMemo(() => problemsByRow(state.problems, sentences.length), [state.problems, sentences.length]);
  const visible = useMemo(
    () =>
      sentences.flatMap((_, i) =>
        !onlyFlagged || i === selected || needsReview(flags[i] ?? [], reports[i] ?? 0, rowProblems[i] ?? []) ? [i] : [],
      ),
    [sentences, flags, reports, rowProblems, onlyFlagged, selected],
  );

  const select = useCallback((index: number) => dispatch({ type: 'select', index }), []);

  const edits = useMemo((): SentenceEdits | null => {
    if (selected === null) return null;
    const index = selected;
    const act = (a: EditorAction) => dispatch(a);
    return {
      setStart: (time) => act({ type: 'setStart', index, time }),
      setEnd: (time) => act({ type: 'setEnd', index, time }),
      split: (afterWord) => act({ type: 'split', index, afterWord }),
      merge: () => act({ type: 'merge', index }),
      remove: () => act({ type: 'deleteSentence', index }),
      moveFirst: () => act({ type: 'moveFirstWordToPrevious', index }),
      moveLast: () => act({ type: 'moveLastWordToNext', index }),
      editWords: (e) => act({ type: 'editWords', index, edits: e }),
      removeWord: (wordIndex) => act({ type: 'removeWord', index, wordIndex }),
    };
  }, [selected]);

  const stateRef = useRef(state);
  const savingRef = useRef(false);

  const save = useCallback(async (): Promise<boolean> => {
    const current = stateRef.current;
    if (savingRef.current) return false;
    if (!current.dirty) return true;
    if (current.problems.length > 0) {
      setNotice({ kind: 'refused' });
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const result = await api.saveTimeline(videoId, toSaveRequest(current, baseVersion));
      dispatch({ type: 'saved', sentences: toDraft(result.sentences) });
      setBaseVersion(result.version);
      setReportsById(new Map(result.sentences.map((s) => [s.id, s.openReports] as const)));
      setTranslating(result.sentences.some((s) => s.translationPending));
      setNotice({ kind: 'saved' });
      onSaved?.(result);
      return true;
    } catch (err) {
      const f = editorFailure(err);
      switch (f.kind) {
        case 'invalid_timeline':
          setNotice({
            kind: 'invalid',
            items: f.problems.map((p) => ({ index: p.index ?? null, text: PROBLEM_TEXT[p.code] ?? p.detail })),
          });
          break;
        case 'timeline_conflict':
          setNotice({ kind: 'conflict', savedBy: f.savedBy, savedAt: f.savedAt });
          break;
        case 'not_found':
          setNotice({ kind: 'error', text: TEXT.lessonRemoved });
          break;
        case 'not_moderator':
          setNotice({ kind: 'error', text: TEXT.roleRemoved });
          void queryClient.invalidateQueries({ queryKey: roleQueryKey });
          break;
        default:
          setNotice({ kind: 'error', text: TEXT.saveFailed });
      }
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [api, videoId, baseVersion, onSaved, queryClient]);

  useRegisterSave(save);

  // "Đang tạo bản dịch…" until the worker wrote the new translations (FR-028).
  useEffect(() => {
    if (!translating) return undefined;
    const controllerAbort = new AbortController();
    const id = window.setInterval(() => {
      api
        .load(videoId, controllerAbort.signal)
        .then((fresh) => {
          if (fresh.timeline.version !== baseVersion || !fresh.timeline.sentences.some((s) => s.translationPending)) {
            setTranslating(false);
          }
        })
        .catch(() => {});
    }, PENDING_POLL_MS);
    return () => {
      window.clearInterval(id);
      controllerAbort.abort();
    };
  }, [translating, api, videoId, baseVersion]);

  // Keyboard shortcuts (research R10).
  const visibleRef = useRef(visible);
  const playerRef = useRef(player);
  useLayoutEffect(() => {
    stateRef.current = state;
    visibleRef.current = visible;
    playerRef.current = player;
  });
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const s = stateRef.current;
      const sel = s.selected;
      const sentence = sel === null ? undefined : s.sentences[sel];
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (mod || e.altKey) return;
      const nudge = config.nudgeS;
      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowDown': {
          const list = visibleRef.current;
          if (list.length === 0) return;
          e.preventDefault();
          const pos = sel === null ? -1 : list.indexOf(sel);
          const nextPos =
            e.key === 'ArrowDown' ? Math.min(list.length - 1, pos + 1) : Math.max(0, pos === -1 ? 0 : pos - 1);
          dispatch({ type: 'select', index: list[nextPos]! });
          return;
        }
        case ' ':
          if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
          if (!sentence || sel === null) return;
          e.preventDefault();
          if (playerRef.current.playing) playerRef.current.controller?.stop();
          else playSentence(playerRef.current, sentence, s.sentences[sel - 1], s.sentences[sel + 1]);
          return;
        case '[':
        case ']':
          if (!sentence || sel === null) return;
          e.preventDefault();
          dispatch({ type: 'setStart', index: sel, time: Math.round((sentence.start + (e.key === ']' ? nudge : -nudge)) * 1000) / 1000 });
          return;
        case '{':
        case '}':
          if (!sentence || sel === null) return;
          e.preventDefault();
          dispatch({ type: 'setEnd', index: sel, time: Math.round((sentence.end + (e.key === '}' ? nudge : -nudge)) * 1000) / 1000 });
          return;
        case 's':
        case 'S': {
          const p = playerRef.current;
          if (!sentence || sel === null || !p.ready || !p.controller) return;
          const after = gapNearest(sentence, p.controller.currentTime());
          if (after === null) return;
          e.preventDefault();
          dispatch({ type: 'split', index: sel, afterWord: after });
          return;
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [config.nudgeS, active]);

  const problemItems: ProblemItem[] =
    notice?.kind === 'refused'
      ? state.problems.map((p) => ({ index: p.index, text: PROBLEM_TEXT[p.code] }))
      : notice?.kind === 'invalid'
        ? notice.items
        : [];
  const showProblems = (notice?.kind === 'refused' && problemItems.length > 0) || notice?.kind === 'invalid';
  const problemRows = new Set(problemItems.flatMap((p) => (p.index === null ? [] : [p.index])));

  const sel = selected === null ? undefined : sentences[selected];

  return (
    <div className={styles.timeline}>
      <div className={styles.topBar}>
        <div className={styles.playerBox}>
          <div className={lessonStyles.playerHost} ref={attachHost} />
          {lesson.video.source === 'audio' && <div className={styles.audioCover} aria-hidden="true">♪</div>}
          {playerState.status === 'loading' && (
            <p className={lessonStyles.playerMessage} role="status">
              {playerText.loading}
            </p>
          )}
          {playerState.status === 'error' && (
            <p className={lessonStyles.playerMessage} role="alert">
              {playerText.error}
            </p>
          )}
        </div>
        <div className={styles.toolbar}>
          <div className={styles.toolbarButtons}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!state.canUndo}
              onClick={() => dispatch({ type: 'undo' })}
            >
              {TEXT.undo}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!state.canRedo}
              onClick={() => dispatch({ type: 'redo' })}
            >
              {TEXT.redo}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!state.dirty || saving}
              onClick={() => {
                dispatch({ type: 'discard' });
                setNotice(null);
              }}
            >
              {TEXT.discard}
            </button>
            <button type="button" className="btn" disabled={!state.dirty || saving} onClick={() => void save()}>
              {TEXT.save}
            </button>
          </div>
          <label className={styles.filter}>
            <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} />
            {TEXT.onlyFlagged}
          </label>
          <div className={styles.messages}>
            {state.dirty && (!notice || notice.kind === 'saved') && (
              <p role="status" className={styles.unsaved}>
                {TEXT.unsaved}
              </p>
            )}
            {notice?.kind === 'saved' && !state.dirty && (
              <p role="status" className="alert-success">
                {TEXT.saved}
              </p>
            )}
            {translating && (
              <p role="status" className={styles.muted}>
                {TEXT.translationPending}
              </p>
            )}
            {notice?.kind === 'conflict' && (
              <p role="alert" className="alert-error">
                {conflictText(notice.savedBy, formatSavedAt(notice.savedAt))}
              </p>
            )}
            {notice?.kind === 'error' && (
              <p role="alert" className="alert-error">
                {notice.text}
              </p>
            )}
            {showProblems && (
              <div role="alert" className="alert-error">
                <p>{saveRefused(problemRows.size || problemItems.length)}</p>
                <ul className={styles.problemList}>
                  {problemItems.map((p, i) => (
                    <li key={i}>
                      {p.index === null ? (
                        p.text
                      ) : (
                        <button type="button" className={styles.linkButton} onClick={() => select(p.index!)}>
                          Câu {p.index + 1}: {p.text}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={styles.columns}>
        <SentenceList
          sentences={sentences}
          flags={flags}
          reports={reports}
          problems={rowProblems}
          visible={visible}
          selected={selected}
          onSelect={select}
        />
        <aside className={styles.panelColumn} aria-label="Câu đang sửa">
          {sel && edits && selected !== null ? (
            <SentencePanel
              index={selected}
              sentence={sel}
              prev={sentences[selected - 1]}
              next={sentences[selected + 1]}
              durationS={state.durationS}
              nudgeS={config.nudgeS}
              player={player}
              edits={edits}
            />
          ) : (
            <p className={styles.muted}>Chọn một câu ở danh sách bên trái để sửa.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
