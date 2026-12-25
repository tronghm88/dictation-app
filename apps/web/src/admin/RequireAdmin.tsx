import { Navigate, Outlet, useLocation } from 'react-router';
import type { LoginLocationState } from '../app/auth/RequireAuth';
import { useAdminAuth } from './AdminAuthContext';

/** Route guard for /admin/* pages: no admin session → the sign-in page, then back here. */
export function RequireAdmin() {
  const { status, expired } = useAdminAuth();
  const { pathname, search } = useLocation();
  if (status === 'loading') {
    return (
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'signedOut') {
    const state: LoginLocationState = { from: `${pathname}${search}`, admin: true, expired };
    return <Navigate to="/login" replace state={state} />;
  }
  return <Outlet />;
}
