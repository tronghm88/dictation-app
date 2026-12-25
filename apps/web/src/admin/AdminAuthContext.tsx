import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createAdminClient, type AdminClient, type AdminSession } from './adminClient';

export type AdminStatus = 'loading' | 'signedIn' | 'signedOut';

export interface AdminAuthValue {
  status: AdminStatus;
  session: AdminSession | null;
  /** True after a session ended on the server (idle or too old). */
  expired: boolean;
  client: AdminClient;
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

/**
 * Admin session state (spec 003 US3). Separate from the learner AuthProvider; the one sign-in
 * page starts the session and the learner sign-out ends it (fast 20261225-074000).
 */
export function AdminAuthProvider({
  children,
  client: injected,
}: {
  children: ReactNode;
  client?: AdminClient;
}) {
  const [client] = useState(() => injected ?? createAdminClient());
  const [status, setStatus] = useState<AdminStatus>('loading');
  const [session, setSession] = useState<AdminSession | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let active = true;
    client
      .get<AdminSession>('/session')
      .then((s) => {
        if (!active) return;
        setSession(s);
        setStatus('signedIn');
      })
      .catch(() => {
        if (active) setStatus('signedOut');
      });
    const unsubscribe = client.onUnauthorized(() => {
      setSession(null);
      setStatus((prev) => {
        if (prev === 'signedIn') setExpired(true);
        return 'signedOut';
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client]);

  const value = useMemo(
    () => ({ status, session, expired, client }),
    [status, session, expired, client],
  );
  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) throw new Error('useAdminAuth must be used inside AdminAuthProvider');
  return ctx;
}
