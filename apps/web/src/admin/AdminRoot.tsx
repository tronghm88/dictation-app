import { Outlet } from 'react-router';
import { AdminAuthProvider } from './AdminAuthContext';

/** Root of the lazy-loaded admin area (spec 003 R11). */
export function AdminRoot() {
  return (
    <AdminAuthProvider>
      <Outlet />
    </AdminAuthProvider>
  );
}
