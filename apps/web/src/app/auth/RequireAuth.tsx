import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './AuthContext';

export interface LoginLocationState {
  from?: string;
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
