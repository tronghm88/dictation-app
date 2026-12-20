import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { isApiError, problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type { AdminSuggestionDetail } from './adminClient';
import { LevelSuggestion } from './LevelSuggestion';
import { libraryQueryKey } from './LibraryPage';
import { SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { MetaFields, categoriesQueryKey } from './MetaFields';
import type { MetaValue } from './MetaFields';
import { SuggestionStatusBadge, suggestionsQueryKey } from './SuggestionsPage';
import { PageHeader } from './ui/PageHeader';
import ui from './ui/ui.module.css';
import styles from './SuggestionPage.module.css';

const dateFmt = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

/** ui-text `suggest.duplicate`. */
const ALREADY_IN_LIBRARY = 'Video này đã có trong thư viện.';
const CHANGED = 'Đề xuất này vừa được xử lý. Đã tải lại.';

type Message = { kind: 'error' | 'success'; text: string; libraryVideoId?: string };

function decisionError(err: unknown): string {
  const code = problemCode(err);
  if (code === 'status_changed') return CHANGED;
  if (code === 'already_in_library') return `${ALREADY_IN_LIBRARY} Đề xuất đã được từ chối tự động.`;
  if (code === 'invalid_tags') return 'Thẻ không hợp lệ: tối đa 10 thẻ, mỗi thẻ tối đa 40 ký tự.';
  if (code === 'category_not_found') return 'Chủ đề này không còn. Hãy chọn chủ đề khác.';
  return 'Không thực hiện được. Hãy thử lại.';
}

/**
 * One suggestion: the lesson's sentences, its suggested level, and approve (with category, level
 * and tags in the same step) or reject (spec 004 US4, US6 scenario 6, US7 scenario 7).
 */
export function SuggestionPage() {
  const { id = '' } = useParams();
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const [meta, setMeta] = useState<MetaValue>({ categoryId: null, cefrLevel: null, tags: [] });
  const [message, setMessage] = useState<Message | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);

  const detailKey = [...suggestionsQueryKey, 'detail', id] as const;
  const suggestion = useQuery({
    queryKey: detailKey,
    queryFn: () => client.get<AdminSuggestionDetail>(`/suggestions/${encodeURIComponent(id)}`),
  });

  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: suggestionsQueryKey });
    void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
    void queryClient.invalidateQueries({ queryKey: categoriesQueryKey });
  };

  const approve = useMutation({
    mutationFn: (body: MetaValue) =>
      client.post<{ libraryVideoId: string; autoRejected: number }>(
        `/suggestions/${encodeURIComponent(id)}/approve`,
        body,
      ),
    onSuccess: (res) => {
      const others =
        res && res.autoRejected > 0 ? ` ${res.autoRejected} đề xuất khác của cùng video đã bị từ chối.` : '';
      setMessage({
        kind: 'success',
        text: `Đã thêm vào thư viện.${others}`,
        libraryVideoId: res?.libraryVideoId,
      });
    },
    onError: (err) => setMessage({ kind: 'error', text: decisionError(err) }),
    onSettled: settle,
  });

  const reject = useMutation({
    mutationFn: () => client.post(`/suggestions/${encodeURIComponent(id)}/reject`),
    onSuccess: () => setMessage({ kind: 'success', text: 'Đã từ chối đề xuất.' }),
    onError: (err) => setMessage({ kind: 'error', text: decisionError(err) }),
    onSettled: () => {
      setConfirmReject(false);
      settle();
    },
  });

  const backLink = <Link to="/admin/suggestions">← Đề xuất</Link>;
  const back = <div className={ui.pageBack}>{backLink}</div>;

  if (suggestion.isPending) {
    return (
      <>
        {back}
        <p role="status" className="page-status">
          Đang tải…
        </p>
      </>
    );
  }
  if (suggestion.isError) {
    const notFound = isApiError(suggestion.error) && suggestion.error.status === 404;
    return (
      <>
        {back}
        <p role="alert" className="alert-error">
          {notFound ? 'Không tìm thấy đề xuất này.' : 'Không tải được đề xuất. Hãy thử lại.'}
        </p>
      </>
    );
  }

  const item = suggestion.data;
  const pending = item.status === 'pending';
  const busy = approve.isPending || reject.isPending;
  const sentences = [...item.sentences].sort((a, b) => a.idx - b.idx);

  function onApprove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    approve.mutate(meta);
  }

  return (
    <>
      <PageHeader back={backLink} title={libraryTitle(item.lesson)} />
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          <span>
            {message.text}
            {message.libraryVideoId && (
              <>
                {' '}
                <Link to={`/admin/library/${encodeURIComponent(message.libraryVideoId)}`}>
                  Mở bài trong thư viện
                </Link>
              </>
            )}
          </span>
        </p>
      )}
      <div className={styles.layout}>
        <section className={`${ui.card} ${styles.facts}`}>
          <dl className={`${ui.facts} ${ui.cardBody}`}>
            <dt>Loại</dt>
            <dd>{SOURCE_LABEL[item.lesson.source]}</dd>
            <dt>Độ dài</dt>
            <dd className={ui.mono}>{formatLength(item.lesson.durationS)}</dd>
            <dt>Người đề xuất</dt>
            <dd>{item.learner}</dd>
            <dt>Ngày đề xuất</dt>
            <dd className={ui.mono}>{dateFmt.format(new Date(item.createdAt))}</dd>
            <dt>Trạng thái</dt>
            <dd>
              <SuggestionStatusBadge status={item.status} />
            </dd>
          </dl>
        </section>
        <div className={styles.side}>
          <LevelSuggestion
            estimate={item.levelEstimate}
            disabled={busy || !pending}
            onUse={pending ? (level) => setMeta((m) => ({ ...m, cefrLevel: level })) : undefined}
          />
          {pending && (
            <form onSubmit={onApprove} noValidate aria-labelledby="approve-title" className={ui.card}>
              <div className={ui.cardHeader}>
                <h2 id="approve-title">Duyệt vào thư viện</h2>
              </div>
              <div className={ui.cardBody}>
                <MetaFields value={meta} onChange={setMeta} disabled={busy} />
                <div className={ui.formActions}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => setConfirmReject(true)}
                  >
                    Từ chối
                  </button>
                  <button type="submit" className="btn" disabled={busy}>
                    Duyệt vào thư viện
                  </button>
                </div>
              </div>
            </form>
          )}
          {confirmReject && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="reject-title"
              className={`${ui.card} ${styles.confirm}`}
            >
              <p id="reject-title" className={styles.confirmText}>
                Từ chối đề xuất này? Người học sẽ thấy bài không được thêm vào thư viện.
              </p>
              <div className={ui.formActions}>
                <button type="button" className="btn btn-secondary" onClick={() => setConfirmReject(false)}>
                  Hủy
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => reject.mutate()}
                >
                  Từ chối
                </button>
              </div>
            </div>
          )}
        </div>
        <section className={`${ui.card} ${styles.sentencesCard}`} aria-labelledby="sentences-title">
          <div className={ui.cardHeader}>
            <h2 id="sentences-title">Các câu ({sentences.length})</h2>
          </div>
          {sentences.length === 0 ? (
            <p className={ui.empty}>Bài học này chưa có câu nào.</p>
          ) : (
            <ol className={styles.sentences} aria-label="Các câu trong bài">
              {sentences.map((s) => (
                <li key={s.idx}>
                  <span className={styles.sentenceText}>{s.text}</span>
                  {s.translationVi && <span className="hint">{s.translationVi}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
