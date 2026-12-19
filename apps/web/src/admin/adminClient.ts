import { toApiError } from '../api/errors';
import type { components, paths } from '@dictation/contracts';

export type AdminUser = components['schemas']['AdminUser'];
export type AdminUserPage = components['schemas']['AdminUserPage'];
export type AdminSession = components['schemas']['AdminSession'];
export type UserStatus = components['schemas']['UserStatus'];
export type AdminDailyQuota = components['schemas']['AdminDailyQuota'];
export type AdminDailyQuotaRequest = components['schemas']['AdminDailyQuotaRequest'];
export type AdminLibraryItem = components['schemas']['AdminLibraryItem'];
export type AdminLibraryPage = components['schemas']['AdminLibraryPage'];
export type AdminLibraryDetail = components['schemas']['AdminLibraryDetail'];
export type VideoStatus = components['schemas']['VideoStatus'];
export type LibraryOrigin = components['schemas']['LibraryOrigin'];
export type Cefr = components['schemas']['Cefr'];
export type Category = components['schemas']['Category'];
export type AdminCategory = components['schemas']['AdminCategory'];
export type LibraryMetaRequest = components['schemas']['LibraryMetaRequest'];
export type LevelEstimate = components['schemas']['LevelEstimate'];
export type AdminUserLessons = components['schemas']['AdminUserLessons'];
export type AdminSuggestion = components['schemas']['AdminSuggestion'];
export type AdminSuggestionDetail = components['schemas']['AdminSuggestionDetail'];
export type AdminSuggestionPage = components['schemas']['AdminSuggestionPage'];
export type SuggestionStatus = components['schemas']['SuggestionStatus'];
/** Body of `PUT /admin/users/{id}/moderator` (spec 005 FR-001). */
export type SetModeratorRequest =
  paths['/admin/users/{id}/moderator']['put']['requestBody']['content']['application/json'];

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface AdminClient {
  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T>;
  post<T = void>(path: string, body?: unknown): Promise<T>;
  put<T = void>(path: string, body?: unknown): Promise<T>;
  patch<T = void>(path: string, body?: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
  /** Called on every 401 except from /login (session ended or expired). Returns an unsubscribe. */
  onUnauthorized(listener: () => void): () => void;
}

/**
 * Client for `/api/admin/*` (contracts/admin-api.md). Uses the httpOnly `admin_session` cookie
 * only: it never sends a learner Bearer token, and it does not try a learner refresh.
 */
export function createAdminClient(fetchImpl?: FetchLike): AdminClient {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const listeners = new Set<() => void>();

  async function send<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
  ) {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {}))
      if (v !== undefined && v !== '') search.set(k, String(v));
    const qs = search.toString();
    const headers = new Headers({ Accept: 'application/json, application/problem+json' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const res = await doFetch(`/api/admin${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status === 401 && path !== '/login') for (const l of listeners) l();
      throw await toApiError(res);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    get: (path, query) => send('GET', path, undefined, query),
    post: (path, body) => send('POST', path, body),
    put: (path, body) => send('PUT', path, body),
    patch: (path, body) => send('PATCH', path, body),
    delete: (path) => send('DELETE', path),
    onUnauthorized(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
