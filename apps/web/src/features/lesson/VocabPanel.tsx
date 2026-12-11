import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '../../api';
import type { ApiClient, VocabItem } from '../../api';
import { notebookQueryKey } from '../notebook/notebookQuery';
import styles from './lesson.module.css';

type VocabType = NonNullable<VocabItem['type']>;

export const VOCAB_TYPE_LABELS: Record<VocabType, string> = {
  word: 'Từ',
  collocation: 'Kết hợp từ',
  phrasal_verb: 'Cụm động từ',
  idiom: 'Thành ngữ',
};

/** Same limit as `POST /notebook` text in the API contract. */
const PHRASE_MAX_LENGTH = 200;

/** Attribute that marks an element holding the sentence text the learner may select from. */
export const SENTENCE_ATTR = 'data-sentence-id';

interface VocabPanelProps {
  api: ApiClient;
  segmentId: string;
  /** The sentence as the learner sees it: coalesce(editedText, text). */
  sentence: string;
  vocab: readonly VocabItem[];
  /** Completed, skipped or revealed. Nothing is shown before (FR-052). */
  done: boolean;
  /**
   * Show the sentence inside the panel. Off when the sentence is already on screen in an
   * element with `data-sentence-id` (selection works there too).
   */
  showSentence?: boolean;
  /** Summary text of the panel, default "Từ vựng". */
  title?: string;
  /** Start closed (the panel of a sentence the learner has already left). */
  collapsed?: boolean;
}

type SaveInput = { kind: 'item'; item: VocabItem & { id: string } } | { kind: 'phrase'; text: string };

/** Selected text inside the sentence element of `segmentId`, trimmed of spaces and punctuation. */
function selectedPhrase(segmentId: string): string | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) return null;
  const inSentence = (node: Node) => {
    const el = node instanceof Element ? node : node.parentElement;
    return el?.closest(`[${SENTENCE_ATTR}]`)?.getAttribute(SENTENCE_ATTR) === segmentId;
  };
  if (!inSentence(selection.anchorNode) || !inSentence(selection.focusNode)) return null;
  const text = selection
    .toString()
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return text && text.length <= PHRASE_MAX_LENGTH ? text : null;
}

function saveErrorMessage(err: unknown): string {
  if (isApiError(err) && err.status === 422 && err.type.endsWith('phrase_not_in_sentence')) {
    return 'Cụm từ này không có trong câu.';
  }
  if (isApiError(err) && err.status === 404) return 'Không tìm thấy câu hoặc từ này nữa.';
  return 'Không lưu được vào sổ. Hãy thử lại.';
}

/**
 * Vocabulary of a finished sentence (US4, T100): items with meanings, "+" to save one, and
 * select a phrase in the sentence to save it by hand (FR-052, FR-053).
 */
export function VocabPanel(props: VocabPanelProps) {
  if (!props.done) return null;
  return <VocabPanelBody {...props} />;
}

function VocabPanelBody({
  api,
  segmentId,
  sentence,
  vocab,
  showSentence = false,
  title = 'Từ vựng',
  collapsed = false,
}: VocabPanelProps) {
  const queryClient = useQueryClient();
  const items = useMemo(
    () => vocab.filter((v): v is VocabItem & { id: string } => typeof v.id === 'string' && !!v.text),
    [vocab],
  );
  // Only to mark items saved earlier; the save itself is idempotent (200 when already saved).
  const notebook = useQuery({
    queryKey: notebookQueryKey,
    queryFn: () => api.get('/notebook'),
    enabled: items.length > 0,
  });
  const [savedHere, setSavedHere] = useState<ReadonlySet<string>>(new Set());
  const saved = useMemo(() => {
    const ids = new Set(savedHere);
    for (const e of notebook.data ?? []) if (e.vocabItemId) ids.add(e.vocabItemId);
    return ids;
  }, [savedHere, notebook.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const onSelect = () => {
      const text = selectedPhrase(segmentId);
      // A collapsed selection (for example a click on the confirm button) keeps the phrase.
      if (text) {
        setPicked(text);
        setMessage(null);
      }
    };
    document.addEventListener('mouseup', onSelect);
    document.addEventListener('keyup', onSelect);
    document.addEventListener('touchend', onSelect);
    return () => {
      document.removeEventListener('mouseup', onSelect);
      document.removeEventListener('keyup', onSelect);
      document.removeEventListener('touchend', onSelect);
    };
  }, [segmentId]);

  const save = useMutation({
    mutationFn: (input: SaveInput) =>
      api.post('/notebook', {
        body: input.kind === 'item' ? { vocabItemId: input.item.id } : { segmentId, text: input.text },
      }),
    onSuccess: (_entry, input) => {
      if (input.kind === 'item') {
        setSavedHere((s) => new Set(s).add(input.item.id));
      } else {
        setPicked(null);
        setMessage(`Đã lưu "${input.text}" vào sổ từ vựng.`);
        window.getSelection()?.removeAllRanges();
      }
      void queryClient.invalidateQueries({ queryKey: notebookQueryKey });
    },
  });
  const pendingItemId = save.isPending && save.variables.kind === 'item' ? save.variables.item.id : null;

  return (
    <details className={styles.vocab} open={!collapsed} data-testid="vocab-panel">
      <summary className={styles.vocabSummary}>
        {title}
        {items.length > 0 && <span className="hint"> ({items.length})</span>}
      </summary>
      {showSentence && (
        <p className={styles.vocabSentence} data-testid="vocab-sentence" {...{ [SENTENCE_ATTR]: segmentId }}>
          {sentence}
        </p>
      )}
      {items.length > 0 ? (
        <ul className={styles.vocabList} aria-label="Từ vựng của câu">
          {items.map((item) => {
            const isSaved = saved.has(item.id);
            const meta = [item.type ? VOCAB_TYPE_LABELS[item.type] : null, item.pos, item.cefr]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={item.id} className={styles.vocabItem}>
                <button
                  type="button"
                  className={styles.vocabAdd}
                  aria-label={isSaved ? `Đã lưu "${item.text}"` : `Lưu "${item.text}" vào sổ`}
                  title={isSaved ? 'Đã có trong sổ từ vựng' : 'Lưu vào sổ từ vựng'}
                  disabled={isSaved || pendingItemId === item.id}
                  onClick={() => save.mutate({ kind: 'item', item })}
                >
                  {isSaved ? '✓' : '+'}
                </button>
                <div className={styles.vocabBody}>
                  <p className={styles.vocabHead}>
                    <strong lang="en">{item.text}</strong>
                    {meta && <span className={styles.vocabMeta}>{meta}</span>}
                  </p>
                  {item.meaningEn && (
                    <p className={styles.vocabMeaning} lang="en">
                      {item.meaningEn}
                    </p>
                  )}
                  {item.meaningVi && <p className={styles.vocabMeaning}>{item.meaningVi}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">Câu này chưa có từ vựng gợi ý.</p>
      )}
      <div aria-live="polite" className={styles.vocabPick}>
        {picked ? (
          <p className={styles.vocabPickRow}>
            <button
              type="button"
              className={styles.pill}
              aria-label={`Lưu cụm "${picked}" vào sổ`}
              disabled={save.isPending}
              onClick={() => save.mutate({ kind: 'phrase', text: picked })}
            >
              + Lưu cụm “<span lang="en">{picked}</span>”
            </button>
            <button type="button" className={styles.pill} onClick={() => setPicked(null)}>
              Huỷ
            </button>
          </p>
        ) : (
          <p className="hint">
            {showSentence ? 'Bôi đen một cụm trong câu' : 'Bôi đen một cụm trong câu ở trên'} để tự thêm vào
            sổ.
          </p>
        )}
        {message && (
          <p role="status" className={styles.vocabNote}>
            {message}
          </p>
        )}
        {save.isError && (
          <p role="alert" className="alert-error">
            {saveErrorMessage(save.error)}
          </p>
        )}
      </div>
    </details>
  );
}
