import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '../../api';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  api: ApiClient;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  api: ApiClient;
  children: ReactNode;
}

/**
 * Keeps the access token in memory only (inside the api client). On start it tries a silent
 * refresh with the httpOnly refresh cookie (research R5). The api client refreshes and retries
 * once on 401; when that fails it reports a lost session and the user becomes anonymous.
 */
export function AuthProvider({ api, children }: AuthProviderProps) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>(() =>
    api.getAccessToken() ? 'authenticated' : 'loading',
  );

  useEffect(() => {
    let active = true;
    if (!api.getAccessToken()) {
      // `refresh()` shares one in-flight request, so StrictMode double effects are safe.
      void api.refresh().then((token) => {
        if (active) setStatus(token ? 'authenticated' : 'anonymous');
      });
    }
    const unsubscribe = api.onSessionLost(() => {
      setStatus('anonymous');
      queryClient.clear();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await api.post('/auth/login', { body: { email, password } });
      api.setAccessToken(result.accessToken ?? null);
      queryClient.clear();
      setStatus(result.accessToken ? 'authenticated' : 'anonymous');
    },
    [api, queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even if the server call fails, forget the session on this device.
    }
    api.setAccessToken(null);
    queryClient.clear();
    setStatus('anonymous');
  }, [api, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, api, login, logout }),
    [status, api, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The typed api client of the current session. */
export function useApi(): ApiClient {
  return useAuth().api;
}
