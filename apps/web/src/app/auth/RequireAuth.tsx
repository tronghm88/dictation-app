import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './AuthContext';

export interface LoginLocationState {
  from?: string;
  /** An admin page sent the person here (fast 20261225-074000). */
  admin?: boolean;
  /** The admin session ended on the server. */
  expired?: boolean;
}

/** Route guard: shows a loader during the silent refresh, then redirects anonymous users. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'anonymous') {
    const state: LoginLocationState = {
      from: `${location.pathname}${location.search}${location.hash}`,
    };
    return <Navigate to="/login" replace state={state} />;
  }
  return <Outlet />;
}
