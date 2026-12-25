import { createElement } from 'react';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, focusManager } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiClient } from '../api';
import { codedProblem, json, mockBackend, problem } from '../test/renderApp';
import { AppProviders } from './AppProviders';
import { roleQueryKey, useRole } from './role';

function setup(routes: Parameters<typeof mockBackend>[0]) {
  const fetch = mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })], ...routes });
  const api = createApiClient({ fetch });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(AppProviders, { api, queryClient, children });
  const view = renderHook(() => useRole(), { wrapper });
  const roleCalls = () => fetch.mock.calls.filter(([u]) => u === '/api/me/role').length;
  return { ...view, fetch, queryClient, roleCalls };
}

afterEach(() => {
  focusManager.setFocused(undefined);
});

describe('useRole (spec 005 US1, T036)', () => {
  it('is not a moderator until loaded, then reads GET /me/role', async () => {
    const { result } = setup({ 'GET /me/role': [json(200, { isModerator: true })] });
    expect(result.current).toEqual({ isModerator: false, isAdmin: false, loaded: false, settled: false });
    await waitFor(() => expect(result.current).toEqual({ isModerator: true, isAdmin: false, loaded: true, settled: true }));
  });

  it('reads the role again when the window gets the focus back (FR-003)', async () => {
    const { result, roleCalls } = setup({
      'GET /me/role': [json(200, { isModerator: true }), json(200, { isModerator: false })],
    });
    await waitFor(() => expect(result.current.isModerator).toBe(true));
    expect(roleCalls()).toBe(1);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(result.current).toEqual({ isModerator: false, isAdmin: false, loaded: true, settled: true }));
    expect(roleCalls()).toBe(2);
  });

  it('does not call the api while signed out', async () => {
    const { result, roleCalls } = setup({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'GET /me/role': [json(200, { isModerator: true })],
    });
    // let the silent refresh finish
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(roleCalls()).toBe(0);
    expect(result.current).toEqual({ isModerator: false, isAdmin: false, loaded: false, settled: false });
  });

  it('treats an error as not a moderator', async () => {
    const { result, queryClient } = setup({ 'GET /me/role': [codedProblem(500, 'internal')] });
    await waitFor(() => expect(queryClient.getQueryState(roleQueryKey)?.status).toBe('error'));
    expect(result.current.isModerator).toBe(false);
  });
});
