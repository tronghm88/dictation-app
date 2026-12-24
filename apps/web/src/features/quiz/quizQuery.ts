import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api';

export const quizQueryKey = (videoId: string) => ['quiz', videoId] as const;

/** The quiz tab's only read; the page also uses it to know whether there are tabs at all. */
export const quizQuery = (api: ApiClient, videoId: string) =>
  queryOptions({
    queryKey: quizQueryKey(videoId),
    queryFn: () => api.getQuiz(videoId),
    // The try changes through this page; read again only on purpose (a refused call).
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    // A retry would delay dictation when the quiz cannot be read.
    retry: false,
    retryOnMount: false,
  });
