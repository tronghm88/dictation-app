import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import type { ApiClient, VocabItem } from '../../api';
import { toSegment } from './lessonModel';
import type { Segment } from './lessonModel';
import styles from './lesson.module.css';

const ANSWER_MAX_LENGTH = 1000;
const NOTE_MAX_LENGTH = 500;

interface CorrectFormProps {
  api: ApiClient;
  segment: Segment;
  /** `vocab` = the items the server still shows for the new text. */
  onSaved(segment: Segment, vocab: VocabItem[]): void;
  onClose(): void;
}

/**
 * Correct the expected answer (F-16, FR-030). Any number of words is allowed; the correction
 * applies only to this learner's copy. Saving the original text again removes the correction.
 */
export function CorrectAnswerForm({ api, segment, onSaved, onClose }: CorrectFormProps) {
  const fieldId = useId();
  const [value, setValue] = useState(segment.editedText ?? segment.text);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(editedText: string | null) {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.patch('/segments/{id}', { params: { id: segment.id }, body: { editedText } });
      onSaved(toSegment(updated, segment.idx) ?? { ...segment, editedText }, updated.vocab ?? []);
      onClose();
    } catch {
      setError('Không lưu được đáp án. Hãy thử lại.');
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = value.trim();
    if (!text) {
      setError('Đáp án không được để trống.');
      return;
    }
    void save(text === segment.text ? null : text);
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} aria-label="Sửa đáp án">
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      <label className="field-label" htmlFor={fieldId}>
        Đáp án đúng
      </label>
      <textarea
        id={fieldId}
        value={value}
        maxLength={ANSWER_MAX_LENGTH}
        onChange={(e) => setValue(e.target.value)}
        spellCheck={false}
        autoFocus
      />
      <p className="hint">Đáp án sửa chỉ áp dụng cho video của bạn.</p>
      <div className={styles.actions}>
        <button type="submit" className="btn" disabled={saving}>
          Lưu đáp án
        </button>
        {segment.editedText !== null && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
            onClick={() => void save(null)}
          >
            Dùng lại đáp án gốc
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Huỷ
        </button>
      </div>
    </form>
  );
}

interface ReportFormProps {
  api: ApiClient;
  segmentId: string;
  onDone(message: string): void;
  onClose(): void;
}

type ReportKind = 'wrong_answer' | 'wrong_proper_noun';

/** Report a wrong expected answer or a wrong proper-noun hint (F-15, H-09). */
export function ReportForm({ api, segmentId, onDone, onClose }: ReportFormProps) {
  const noteId = useId();
  const [kind, setKind] = useState<ReportKind>('wrong_answer');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const trimmed = note.trim();
      await api.post('/segments/{id}/report', {
        params: { id: segmentId },
        body: trimmed ? { kind, note: trimmed } : { kind },
      });
      onDone('Đã gửi báo lỗi. Cảm ơn bạn!');
    } catch {
      setError('Không gửi được báo lỗi. Hãy thử lại.');
    } finally {
      setSending(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(e) => void onSubmit(e)} aria-label="Báo lỗi câu này">
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      <fieldset>
        <legend className="field-label">Loại lỗi</legend>
        <label>
          <input
            type="radio"
            name="report-kind"
            checked={kind === 'wrong_answer'}
            onChange={() => setKind('wrong_answer')}
          />{' '}
          Đáp án sai
        </label>
        <label>
          <input
            type="radio"
            name="report-kind"
            checked={kind === 'wrong_proper_noun'}
            onChange={() => setKind('wrong_proper_noun')}
          />{' '}
          Gợi ý tên riêng sai
        </label>
      </fieldset>
      <label className="field-label" htmlFor={noteId}>
        Ghi chú (không bắt buộc)
      </label>
      <textarea
        id={noteId}
        value={note}
        maxLength={NOTE_MAX_LENGTH}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className={styles.actions}>
        <button type="submit" className="btn" disabled={sending}>
          Gửi báo lỗi
        </button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Huỷ
        </button>
      </div>
    </form>
  );
}
