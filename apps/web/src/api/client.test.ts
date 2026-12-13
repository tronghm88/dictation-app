import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeXhr } from '../test/fakeXhr';
import { createApiClient } from './client';
import { ApiError } from './errors';

const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

const empty = (status: number) => new Response(null, { status });

function authHeader(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('Authorization');
}

describe('createApiClient', () => {
  it('sends requests to /api with credentials and the bearer token', async () => {
    const fetch = vi.fn().mockResolvedValue(json(200, []));
    const api = createApiClient({ fetch });
    api.setAccessToken('tok-1');

    const devices = await api.get('/devices');

    expect(devices).toEqual([]);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/devices');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(authHeader(init)).toBe('Bearer tok-1');
  });

  it('fills path parameters and sends a JSON body', async () => {
    const fetch = vi.fn().mockResolvedValue(empty(204));
    const api = createApiClient({ fetch });

    await api.post('/devices/{id}/revoke', { params: { id: 'a b' } });
    await api.post('/auth/device/confirm', { body: { userCode: 'ABCD1234' } });

    expect(fetch.mock.calls[0]?.[0]).toBe('/api/devices/a%20b/revoke');
    const init = fetch.mock.calls[1]?.[1] as RequestInit;
    expect(init.body).toBe(JSON.stringify({ userCode: 'ABCD1234' }));
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('passes keepalive to fetch for saves on page hide', async () => {
    const fetch = vi.fn().mockResolvedValue(empty(204));
    const api = createApiClient({ fetch });

    await api.patch('/attempts/{id}', { params: { id: 'a1' }, body: { submits: 1 }, keepalive: true });
    await api.post('/sessions/{id}/end', { params: { id: 's1' } });

    expect((fetch.mock.calls[0]?.[1] as RequestInit).keepalive).toBe(true);
    expect((fetch.mock.calls[1]?.[1] as RequestInit).keepalive).toBeUndefined();
  });

  it('returns the HTTP status with the body when asked (201 vs 200 on POST /videos)', async () => {
    const created = { id: 'v1', status: 'queued' };
    const fetch = vi.fn().mockResolvedValueOnce(json(201, created)).mockResolvedValueOnce(json(200, created));
    const api = createApiClient({ fetch });

    await expect(api.postWithStatus('/videos', { body: { url: 'https://youtu.be/x' } })).resolves.toEqual({
      status: 201,
      body: created,
    });
    await expect(api.postWithStatus('/videos', { body: { url: 'https://youtu.be/x' } })).resolves.toEqual({
      status: 200,
      body: created,
    });
  });

  it('parses RFC 9457 problem+json into an ApiError', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        json(
          404,
          { type: 'https://errors/not-found', title: 'Not Found', status: 404, detail: 'No such code' },
          'application/problem+json',
        ),
      );
    const api = createApiClient({ fetch });

    const err = await api
      .post('/auth/device/confirm', { body: { userCode: 'ABCD1234' } })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(404);
    expect(apiErr.type).toBe('https://errors/not-found');
    expect(apiErr.title).toBe('Not Found');
    expect(apiErr.detail).toBe('No such code');
    expect(apiErr.message).toBe('No such code');
  });

  it('builds an ApiError when the error body is not JSON', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response('oops', { status: 500, statusText: 'Server Error' }));
    const api = createApiClient({ fetch });

    const err = (await api.get('/devices').catch((e: unknown) => e)) as ApiError;

    expect(err.status).toBe(500);
    expect(err.title).toBe('Server Error');
    expect(err.problem).toBeUndefined();
  });

  it('refreshes once on 401 and retries the request with the new token', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(401, { title: 'Unauthorized', status: 401 }))
      .mockResolvedValueOnce(json(200, { accessToken: 'tok-2', expiresIn: 900 }))
      .mockResolvedValueOnce(json(200, [{ id: 'd1', name: 'pc' }]));
    const api = createApiClient({ fetch });
    api.setAccessToken('tok-old');

    const devices = await api.get('/devices');

    expect(devices).toEqual([{ id: 'd1', name: 'pc' }]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1]?.[0]).toBe('/api/auth/refresh');
    expect((fetch.mock.calls[1]?.[1] as RequestInit).credentials).toBe('include');
    expect(authHeader(fetch.mock.calls[2]?.[1] as RequestInit)).toBe('Bearer tok-2');
    expect(api.getAccessToken()).toBe('tok-2');
  });

  it('does not retry more than once and reports the lost session', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(401, { status: 401 }))
      .mockResolvedValueOnce(json(200, { accessToken: 'tok-2' }))
      .mockResolvedValueOnce(json(401, { status: 401, title: 'Unauthorized' }));
    const api = createApiClient({ fetch });
    const lost = vi.fn();
    api.onSessionLost(lost);

    const err = (await api.get('/devices').catch((e: unknown) => e)) as ApiError;

    expect(err.status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(api.getAccessToken()).toBeNull();
  });

  it('reports the lost session when the refresh fails', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(401, { status: 401 }))
      .mockResolvedValueOnce(json(401, { status: 401 }, 'application/problem+json'));
    const api = createApiClient({ fetch });
    const lost = vi.fn();
    api.onSessionLost(lost);

    await expect(api.get('/devices')).rejects.toBeInstanceOf(ApiError);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on a 401 from login', async () => {
    const fetch = vi.fn().mockResolvedValue(json(401, { title: 'Bad credentials', status: 401 }));
    const api = createApiClient({ fetch });

    await expect(
      api.post('/auth/login', { body: { email: 'a@b.c', password: 'password1' } }),
    ).rejects.toMatchObject({ status: 401, title: 'Bad credentials' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('shares one refresh request between concurrent calls', async () => {
    let resolve: (r: Response) => void = () => {};
    const fetch = vi.fn().mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    const api = createApiClient({ fetch });

    const a = api.refresh();
    const b = api.refresh();
    resolve(json(200, { accessToken: 'tok-3' }));

    expect(await a).toBe('tok-3');
    expect(await b).toBe('tok-3');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('createApiClient spec 002/004 additions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a list query parameter as repeated keys (tag filters)', async () => {
    const fetch = vi.fn().mockResolvedValue(json(200, []));
    const api = createApiClient({ fetch });
    await api.get('/videos', { query: { origin: 'library', tag: ['job interview', 'travel'] } });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/videos?origin=library&tag=job+interview&tag=travel');
  });

  it('deleteVideo sends DELETE /videos/{id}', async () => {
    const fetch = vi.fn().mockResolvedValue(empty(204));
    const api = createApiClient({ fetch });
    await api.deleteVideo('v 1');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/videos/v%201');
    expect(init.method).toBe('DELETE');
  });

  it('uploadAudio posts the file with progress, and refreshes once on 401', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(401, { title: 'Unauthorized', status: 401 }))
      .mockResolvedValueOnce(json(200, { accessToken: 'tok-2' }))
      .mockResolvedValueOnce(json(201, { id: 'v1', source: 'audio', status: 'queued' }));
    const xhr = installFakeXhr((input, init) => fetch(input, init) as Promise<Response>);
    const api = createApiClient({ fetch });
    api.setAccessToken('tok-1');
    const progress: number[] = [];

    const video = await api.uploadAudio(new File(['abc'], 'a.mp3', { type: 'audio/mpeg' }), (f) =>
      progress.push(f),
    );

    expect(video).toEqual({ id: 'v1', source: 'audio', status: 'queued' });
    expect(xhr.sent.map((s) => s.headers.Authorization)).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    expect(progress).toContain(0.5);
    expect(progress.at(-1)).toBe(1);
  });

  it('uploadAudio turns an error answer into an ApiError with the problem code', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        json(409, { type: 'urn:dictation:problem:duplicate_audio', title: 'dup', status: 409 }, 'application/problem+json'),
      );
    installFakeXhr((input, init) => fetch(input, init) as Promise<Response>);
    const api = createApiClient({ fetch });
    await expect(api.uploadAudio(new File(['abc'], 'a.mp3'))).rejects.toMatchObject({
      status: 409,
      type: 'urn:dictation:problem:duplicate_audio',
    });
  });

  it('uploadAudio rejects with AbortError when aborted', async () => {
    installFakeXhr(vi.fn(), { hold: true });
    const api = createApiClient({ fetch: vi.fn() });
    const controller = new AbortController();
    const pending = api.uploadAudio(new File(['abc'], 'a.mp3'), undefined, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
