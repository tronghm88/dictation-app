import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { problemCode } from '../../api';
import type { SuggestionStatus } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { SUGGESTION_LABELS, limitsQueryKey, videosQueryKey } from '../videos/videosQuery';
import styles from './lesson.module.css';

/** ui-text `suggest.action` and `suggest.duplicate`. */
export const SUGGEST_ACTION = 'Đề xuất vào thư viện';
const SUGGEST_DUPLICATE = 'Video này đã có trong thư viện.';

/**
 * "Suggest to library" on a learner's own ready lesson (spec 004 US4, FR-014). Hidden without
 * library access or when the library is off; after a suggestion the state is shown instead.
 */
export function SuggestToLibrary({
  videoId,
  initial,
}: {
  videoId: string;
  initial: SuggestionStatus | null;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  const [status, setStatus] = useState<SuggestionStatus | null>(initial);
  const [error, setError] = useState<string | null>(null);

  const suggest = useMutation({
    mutationFn: () => api.post('/videos/{id}/suggest', { params: { id: videoId } }),
    onSuccess: () => {
      setError(null);
      setStatus('pending');
    },
    onError: (err) => {
      const code = problemCode(err);
      if (code === 'already_suggested') {
        setError(null);
        setStatus('pending');
      } else if (code === 'already_in_library') {
        setError(SUGGEST_DUPLICATE);
      } else {
        setError('Không gửi được đề xuất. Hãy thử lại.');
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: videosQueryKey }),
  });

  if (status) {
    return (
      <span className={styles.suggestState} data-testid="suggestion-status">
        {SUGGESTION_LABELS[status]}
      </span>
    );
  }
  const canSuggest = Boolean(limits.data?.libraryAccess && limits.data.libraryEnabled);
  if (!canSuggest) return null;
  return (
    <span className={styles.suggest}>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={suggest.isPending}
        onClick={() => suggest.mutate()}
      >
        {SUGGEST_ACTION}
      </button>
      {error && (
        <span role="alert" className="alert-error">
          {error}
        </span>
      )}
    </span>
  );
}
