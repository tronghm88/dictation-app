import { toApiError } from './errors';
import type {
  AccessToken,
  AudioUrl,
  HttpMethod,
  LessonTab,
  MyLimits,
  Operation,
  PathsWith,
  Quiz,
  QuizReport,
  QuizTryResult,
  QuizTrySave,
  QuizTryState,
  RequestOptions,
  SuccessBody,
  Video,
} from './types';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Options are optional only when the operation needs nothing (no required body or params). */
type Args<O> =
  object extends RequestOptions<O> ? [options?: RequestOptions<O>] : [options: RequestOptions<O>];

export interface ApiClientConfig {
  /** Base URL of the public API (default `/api`). */
  baseUrl?: string;
  /** Fetch implementation (default: global fetch). Injected in tests. */
  fetch?: FetchLike;
}

export interface ApiClient {
  request<M extends HttpMethod, P extends PathsWith<M>>(
    method: M,
    path: P,
    ...args: Args<Operation<P, M>>
  ): Promise<SuccessBody<Operation<P, M>>>;
  get<P extends PathsWith<'get'>>(
    path: P,
    ...args: Args<Operation<P, 'get'>>
  ): Promise<SuccessBody<Operation<P, 'get'>>>;
  post<P extends PathsWith<'post'>>(
    path: P,
    ...args: Args<Operation<P, 'post'>>
  ): Promise<SuccessBody<Operation<P, 'post'>>>;
  put<P extends PathsWith<'put'>>(
    path: P,
    ...args: Args<Operation<P, 'put'>>
  ): Promise<SuccessBody<Operation<P, 'put'>>>;
  patch<P extends PathsWith<'patch'>>(
    path: P,
    ...args: Args<Operation<P, 'patch'>>
  ): Promise<SuccessBody<Operation<P, 'patch'>>>;
  delete<P extends PathsWith<'delete'>>(
    path: P,
    ...args: Args<Operation<P, 'delete'>>
  ): Promise<SuccessBody<Operation<P, 'delete'>>>;
  /** Like `post`, but also returns the HTTP status (for example 201 new vs 200 existing). */
  postWithStatus<P extends PathsWith<'post'>>(
    path: P,
    ...args: Args<Operation<P, 'post'>>
  ): Promise<{ status: number; body: SuccessBody<Operation<P, 'post'>> }>;
  /**
   * Short-lived link to the playback file of an audio lesson (spec 002 R5). The URL is a bearer
   * credential until it expires: keep it in memory only and never log it.
   */
  getAudioUrl(videoId: string): Promise<AudioUrl>;
  /** The learner's daily lesson quota and length limits (spec 004 FR-022). */
  getLimits(): Promise<MyLimits>;
  /** Cancels a waiting own lesson (spec 004 FR-028a); `409 already_started` once the worker has it. */
  cancelVideo(videoId: string): Promise<void>;
  /**
   * Deletes an own ready or failed lesson (spec 002 FR-027): its stored audio too. `502
   * audio_store_unavailable` when the audio could not be deleted (nothing changed).
   */
  deleteVideo(videoId: string): Promise<void>;
  /**
   * Uploads one audio file as a new own lesson (spec 002 US5, `POST /videos/audio`). Uses
   * `XMLHttpRequest` so that the upload progress can be shown (`onProgress` gets 0..1). Errors
   * are `ApiError`s like the other calls; `signal` aborts the upload (nothing is kept, FR-019).
   */
  uploadAudio(file: File, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Video>;
  /** The quiz tab's only read (spec 007). Never carries correct answers or evidence. */
  getQuiz(videoId: string): Promise<Quiz>;
  /** The open try of the lesson, else a new one. Uses no listen. */
  startQuizTry(videoId: string): Promise<QuizTryState>;
  /** Resumes the unfinished listen or starts the next one; asked before each play (R5). */
  startQuizListen(tryId: string): Promise<QuizTryState>;
  /** Saves answers, position or the end of a listen; `keepalive` lets it outlive the page. */
  saveQuizTry(tryId: string, body: QuizTrySave, options?: { keepalive?: boolean }): Promise<QuizTryState>;
  /** Uses one short replay of the part that starts at `startS`. */
  startQuizShortPlay(tryId: string, startS: number): Promise<QuizTryState>;
  /** Submits the try; idempotent. `409 blank_answers` unless `confirmBlank`. */
  submitQuizTry(tryId: string, confirmBlank: boolean): Promise<QuizTryResult>;
  /** Result of a submitted try: the only answer with correct options and the transcript. */
  getQuizResult(tryId: string): Promise<QuizTryResult>;
  /** Remembers the tab the learner opened on this lesson (spec 007 FR-032). */
  saveLessonTab(videoId: string, tab: LessonTab): Promise<void>;
  /** Reports a question of a library lesson after a submit; a repeat changes nothing. */
  reportQuizQuestion(questionId: string, report: QuizReport): Promise<void>;
  /** Asks for a new quiz of an own lesson (FR-037). */
  recreateQuiz(videoId: string): Promise<void>;
  /** Current access token (memory only, never persisted). */
  getAccessToken(): string | null;
  setAccessToken(token: string | null): void;
  /**
   * Gets a new access token with the refresh cookie. Concurrent calls share one request, so the
   * rotating refresh token is used only once. Resolves `null` when the session is gone.
   */
  refresh(): Promise<string | null>;
  /** Called when a request stays 401 after a refresh, or the refresh fails. */
  onSessionLost(listener: () => void): () => void;
}

/**
 * Endpoints that must never trigger refresh-and-retry. `/auth/logout` is not one of them: with an
 * expired access token it must refresh and retry, or the refresh cookie stays usable.
 */
const NO_RETRY_PATHS = new Set<string>(['/auth/login', '/auth/google', '/auth/refresh']);

interface RawOptions {
  body?: unknown;
  params?: Record<string, string | number>;
  query?: Record<string, string | number | boolean | readonly string[] | undefined | null>;
  signal?: AbortSignal;
  keepalive?: boolean;
}

function buildUrl(baseUrl: string, path: string, opts: RawOptions): string {
  const filled = path.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const value = opts.params?.[name];
    if (value === undefined) throw new Error(`Missing path parameter "${name}" for ${path}`);
    return encodeURIComponent(String(value));
  });
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(opts.query ?? {})) {
    if (value === undefined || value === null) continue;
    // A list is sent as a repeated parameter (`tag=a&tag=b`).
    if (Array.isArray(value)) for (const v of value as readonly string[]) search.append(key, v);
    else search.set(key, String(value));
  }
  const qs = search.toString();
  return `${baseUrl}${filled}${qs ? `?${qs}` : ''}`;
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  const contentType = res.headers.get('content-type') ?? '';
  return contentType.includes('json') ? (JSON.parse(text) as unknown) : text;
}

/**
 * `POST` of one file as `multipart/form-data` with `XMLHttpRequest` (fetch has no upload
 * progress). Resolves a `Response` built from the answer so the usual error handling applies;
 * rejects like fetch on a network error (`TypeError`) or an abort (`AbortError`).
 */
function xhrUpload(
  url: string,
  file: File,
  token: string | null,
  onProgress: ((fraction: number) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json, application/problem+json');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(Math.min(1, e.loaded / e.total));
    };
    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => signal?.removeEventListener('abort', onAbort);
    xhr.onload = () => {
      done();
      const contentType = xhr.getResponseHeader('content-type');
      const body = xhr.status === 204 || xhr.status === 205 ? null : xhr.responseText;
      resolve(
        new Response(body, {
          status: xhr.status,
          statusText: xhr.statusText,
          headers: contentType ? { 'content-type': contentType } : {},
        }),
      );
    };
    xhr.onerror = () => {
      done();
      reject(new TypeError('Network error during upload'));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export function createApiClient(config: ApiClientConfig = {}): ApiClient {
  const baseUrl = config.baseUrl ?? '/api';
  const doFetch: FetchLike = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  let accessToken: string | null = null;
  let refreshing: Promise<string | null> | null = null;
  const sessionListeners = new Set<() => void>();

  const notifySessionLost = () => {
    for (const listener of sessionListeners) listener();
  };

  async function send(method: HttpMethod, path: string, opts: RawOptions): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json, application/problem+json' });
    if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    return doFetch(buildUrl(baseUrl, path, opts), {
      method: method.toUpperCase(),
      headers,
      credentials: 'include',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
      keepalive: opts.keepalive,
    });
  }

  async function refresh(): Promise<string | null> {
    refreshing ??= (async () => {
      try {
        const res = await doFetch(`${baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: { Accept: 'application/json' },
          credentials: 'include',
        });
        if (!res.ok) {
          accessToken = null;
          return null;
        }
        const body = (await readBody(res)) as AccessToken | undefined;
        accessToken = body?.accessToken ?? null;
        return accessToken;
      } catch {
        // Network error: keep the user anonymous for now.
        accessToken = null;
        return null;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function requestWithStatus(
    method: HttpMethod,
    path: string,
    options?: RawOptions,
  ): Promise<{ status: number; body: unknown }> {
    const opts = options ?? {};
    let res = await send(method, path, opts);
    if (res.status === 401 && !NO_RETRY_PATHS.has(path)) {
      const token = await refresh();
      if (token) {
        res = await send(method, path, opts);
      }
      if (res.status === 401) {
        accessToken = null;
        notifySessionLost();
      }
    }
    if (!res.ok) throw await toApiError(res);
    return { status: res.status, body: await readBody(res) };
  }

  async function request(method: HttpMethod, path: string, options?: RawOptions): Promise<unknown> {
    return (await requestWithStatus(method, path, options)).body;
  }

  // The typed surface is checked by the `ApiClient` interface; the runtime works on raw options.
  const call =
    (method: HttpMethod) =>
    (path: string, options?: RawOptions): Promise<unknown> =>
      request(method, path, options);

  const client = {
    request: (method: HttpMethod, path: string, options?: RawOptions) => request(method, path, options),
    get: call('get'),
    post: call('post'),
    put: call('put'),
    patch: call('patch'),
    delete: call('delete'),
    postWithStatus: (path: string, options?: RawOptions) => requestWithStatus('post', path, options),
    getAudioUrl: (videoId: string) => request('get', '/videos/{id}/audio', { params: { id: videoId } }),
    getLimits: () => request('get', '/me/limits'),
    cancelVideo: async (videoId: string) => {
      await request('delete', '/videos/{id}', { params: { id: videoId } });
    },
    deleteVideo: async (videoId: string) => {
      await request('delete', '/videos/{id}', { params: { id: videoId } });
    },
    uploadAudio: async (file: File, onProgress?: (fraction: number) => void, signal?: AbortSignal) => {
      const url = `${baseUrl}/videos/audio`;
      let res = await xhrUpload(url, file, accessToken, onProgress, signal);
      if (res.status === 401) {
        // The api answers 401 before it reads the body; try once more with a new token.
        const token = await refresh();
        if (token) res = await xhrUpload(url, file, token, onProgress, signal);
        if (res.status === 401) {
          accessToken = null;
          notifySessionLost();
        }
      }
      if (!res.ok) throw await toApiError(res);
      return (await readBody(res)) as Video;
    },
    getQuiz: (videoId: string) => request('get', '/videos/{videoId}/quiz', { params: { videoId } }),
    startQuizTry: (videoId: string) => request('post', '/videos/{videoId}/quiz/tries', { params: { videoId } }),
    startQuizListen: (tryId: string) => request('post', '/quiz-tries/{tryId}/listens', { params: { tryId } }),
    saveQuizTry: (tryId: string, body: QuizTrySave, options?: { keepalive?: boolean }) =>
      request('patch', '/quiz-tries/{tryId}', { params: { tryId }, body, keepalive: options?.keepalive }),
    startQuizShortPlay: (tryId: string, startS: number) =>
      request('post', '/quiz-tries/{tryId}/short-plays', { params: { tryId }, body: { startS } }),
    submitQuizTry: (tryId: string, confirmBlank: boolean) =>
      request('post', '/quiz-tries/{tryId}/submit', { params: { tryId }, body: { confirmBlank } }),
    getQuizResult: (tryId: string) => request('get', '/quiz-tries/{tryId}', { params: { tryId } }),
    saveLessonTab: async (videoId: string, tab: LessonTab) => {
      await request('put', '/videos/{videoId}/tab', { params: { videoId }, body: { tab } });
    },
    reportQuizQuestion: async (questionId: string, report: QuizReport) => {
      await request('post', '/quiz-questions/{questionId}/report', { params: { questionId }, body: report });
    },
    recreateQuiz: async (videoId: string) => {
      await request('post', '/videos/{videoId}/quiz/recreate', { params: { videoId } });
    },
    getAccessToken: () => accessToken,
    setAccessToken: (token: string | null) => {
      accessToken = token;
    },
    refresh,
    onSessionLost: (listener: () => void) => {
      sessionListeners.add(listener);
      return () => {
        sessionListeners.delete(listener);
      };
    },
  };
  return client as unknown as ApiClient;
}
