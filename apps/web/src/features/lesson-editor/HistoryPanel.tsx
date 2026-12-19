import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal } from '../../app/Modal';
import { editorFailure } from './editorApi';
import type { EditorApi, SegmentReportCore, TimelineSaveResponse, TimelineVersion } from './editorApi';
import { conflictText } from './editorText';
import styles from './editor.module.css';
import own from './HistoryPanel.module.css';

/** contracts/ui-text.md "History (admin)"; the other texts were added at implementation (T084). */
export const HISTORY_TEXT = {
  title: 'Lịch sử',
  listLabel: 'Các phiên bản',
  loading: 'Đang tải lịch sử…',
  loadFailed: 'Không tải được lịch sử.',
  empty: 'Chưa có lần lưu nào.',
  version: (n: number) => `Phiên bản ${n}`,
  inUse: 'Đang dùng',
  original: 'Bản gốc',
  noChange: 'không đổi câu nào',
  restoredFrom: (n: number) => `Khôi phục từ phiên bản ${n}`,
  restore: (n: number) => `Khôi phục phiên bản ${n}`,
  confirmTitle: (n: number) => `Khôi phục phiên bản ${n}?`,
  confirmText: (n: number) =>
    `Danh sách câu của bài sẽ trở lại như phiên bản ${n}. Việc khôi phục được lưu thành một phiên bản mới và học viên sẽ thấy ngay.`,
  cancel: 'Huỷ',
  restored: (n: number) => `Đã khôi phục phiên bản ${n}. Học viên sẽ thấy câu mới khi mở lại bài.`,
  restoreFailed: 'Không khôi phục được. Hãy thử lại.',
  versionGone: 'Không tìm thấy phiên bản này. Hãy tải lại trang.',
  saveFirst: 'Lưu hoặc bỏ thay đổi trước khi khôi phục.',
} as const;

export interface HistoryPanelProps {
  api: EditorApi<SegmentReportCore>;
  videoId: string;
  /** Timeline version the editor holds: the base of a restore, and the version shown as in use. */
  currentVersion: number;
  /** The Timeline section has unsaved changes: a restore would throw them away, so it waits. */
  blocked: boolean;
  /** After a successful restore, with the api answer (a new version). */
  onRestored(result: TimelineSaveResponse): void;
}

const formatTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
};

function summaryText(v: TimelineVersion): string {
  const s = v.summary;
  const parts = [
    s.changed > 0 && `${s.changed} câu sửa`,
    s.added > 0 && `${s.added} câu thêm`,
    s.retired > 0 && `${s.retired} câu bỏ`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : HISTORY_TEXT.noChange;
}

/**
 * Saved timeline versions of a lesson, newest first (spec 005 FR-027, research R11): number,
 * time, who saved and a summary. "Khôi phục phiên bản {n}" (after a confirm) only when the api
 * can restore — the admin's (US5); a restore is a new version.
 */
export function HistoryPanel({ api, videoId, currentVersion, blocked, onRestored }: HistoryPanelProps) {
  const headingId = useId();
  const history = useQuery({
    // The version is part of the key: every save or restore shows the new list.
    queryKey: ['lesson-editor', api.kind, videoId, 'history', currentVersion],
    queryFn: ({ signal }) => api.history(videoId, signal),
    refetchOnWindowFocus: false,
  });
  const [confirm, setConfirm] = useState<number | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const restore = useMutation({
    mutationFn: (version: number) => {
      if (!api.restore) throw new Error('restore is not offered');
      return api.restore(videoId, { version, baseVersion: currentVersion });
    },
    onSuccess: (result, version) => {
      setConfirm(null);
      setMessage({ kind: 'success', text: HISTORY_TEXT.restored(version) });
      onRestored(result);
    },
    onError: (err) => {
      setConfirm(null);
      const f = editorFailure(err);
      setMessage({
        kind: 'error',
        text:
          f.kind === 'timeline_conflict'
            ? conflictText(f.savedBy, formatTime(f.savedAt))
            : f.kind === 'not_found'
              ? HISTORY_TEXT.versionGone
              : HISTORY_TEXT.restoreFailed,
      });
    },
  });

  const canRestore = api.restore !== undefined;

  return (
    <section aria-labelledby={headingId} className={own.history}>
      <h2 id={headingId}>{HISTORY_TEXT.title}</h2>
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
        </p>
      )}
      {canRestore && blocked && <p className={styles.muted}>{HISTORY_TEXT.saveFirst}</p>}
      {history.isPending && (
        <p role="status" className="page-status">
          {HISTORY_TEXT.loading}
        </p>
      )}
      {history.isError && (
        <p role="alert" className="alert-error">
          {HISTORY_TEXT.loadFailed}
        </p>
      )}
      {history.data &&
        (history.data.versions.length === 0 ? (
          <p className={styles.muted}>{HISTORY_TEXT.empty}</p>
        ) : (
          <ol aria-label={HISTORY_TEXT.listLabel} className={own.list}>
            {history.data.versions.map((v) => {
              const inUse = v.version === currentVersion;
              return (
                <li key={v.version} className={own.item}>
                  <div>
                    <strong>{HISTORY_TEXT.version(v.version)}</strong>
                    {inUse && <span className={`${styles.chip} ${own.inUse}`}>{HISTORY_TEXT.inUse}</span>}
                    {' · '}
                    <time dateTime={v.savedAt}>{formatTime(v.savedAt)}</time>
                    {' · '}
                    {v.version === 0 ? HISTORY_TEXT.original : (v.savedBy ?? '—')}
                  </div>
                  {v.version > 0 && (
                    <div className={styles.muted}>
                      {`${v.sentencesBefore} → ${v.sentencesAfter} câu · ${summaryText(v)}`}
                      {v.restoredFrom !== null && ` · ${HISTORY_TEXT.restoredFrom(v.restoredFrom)}`}
                    </div>
                  )}
                  {canRestore && !inUse && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={blocked || restore.isPending}
                      onClick={() => {
                        setMessage(null);
                        setConfirm(v.version);
                      }}
                    >
                      {HISTORY_TEXT.restore(v.version)}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        ))}

      {confirm !== null && (
        <Modal
          title={HISTORY_TEXT.confirmTitle(confirm)}
          onClose={() => setConfirm(null)}
          locked={restore.isPending}
        >
          <p>{HISTORY_TEXT.confirmText(confirm)}</p>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className="btn"
              disabled={restore.isPending}
              onClick={() => restore.mutate(confirm)}
            >
              {HISTORY_TEXT.restore(confirm)}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={restore.isPending}
              onClick={() => setConfirm(null)}
            >
              {HISTORY_TEXT.cancel}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
