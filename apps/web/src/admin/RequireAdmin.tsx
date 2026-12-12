import { Navigate, Outlet } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';

/** Route guard for /admin/* pages: no admin session → /admin/login. */
export function RequireAdmin() {
  const { status } = useAdminAuth();
  if (status === 'loading') {
    return (
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'signedOut') return <Navigate to="/admin/login" replace />;
  return <Outlet />;
}
