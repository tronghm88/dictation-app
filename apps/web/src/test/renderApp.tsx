import { StrictMode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { createApiClient } from '../api';
import { AppProviders } from '../app/AppProviders';
import { createQueryClient } from '../app/queryClient';
import { routes } from '../app/routes';

export const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

export const problem = (status: number, title: string) =>
  json(status, { type: 'about:blank', title, status }, 'application/problem+json');

export const noContent = () => new Response(null, { status: 204 });

/** A problem with the api's `urn:dictation:problem:<code>` type and extra members. */
export const codedProblem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(
    status,
    { type: `urn:dictation:problem:${code}`, title: code, status, code, ...extra },
    'application/problem+json',
  );

type Handler = (init: RequestInit) => Response | Promise<Response>;

/**
 * Fake backend. Keys are "METHOD /path" (without the /api base). A handler may be a list of
 * responses used in order (the last one repeats). Unknown routes answer 404.
 */
export function mockBackend(routesMap: Record<string, Handler | Response[]>) {
  const counters = new Map<string, number>();
  return vi.fn(async (input: string, init: RequestInit) => {
    const key = `${init.method ?? 'GET'} ${input.replace(/^\/api/, '').split('?')[0]}`;
    const handler = routesMap[key];
    if (!handler) return problem(404, `No mock for ${key}`);
    if (Array.isArray(handler)) {
      const n = counters.get(key) ?? 0;
      counters.set(key, n + 1);
      const res = handler[Math.min(n, handler.length - 1)];
      if (!res) throw new Error(`Empty mock list for ${key}`);
      return res.clone();
    }
    return handler(init);
  });
}

/** Renders the real route table at `path` with a mocked fetch, in StrictMode like main.tsx. */
export function renderApp(path: string, fetch: ReturnType<typeof mockBackend>) {
  const api = createApiClient({ fetch });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <StrictMode>
      <AppProviders api={api} queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
  return { ...utils, router, api, queryClient };
}
