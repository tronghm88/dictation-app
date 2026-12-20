import { Outlet } from 'react-router';
import { AdminAuthProvider } from './AdminAuthContext';
import { AdminThemeProvider } from './ui/AdminTheme';

/** Root of the lazy-loaded admin area (spec 003 R11), inside the admin theme (fast 20261220-192028). */
export function AdminRoot() {
  return (
    <AdminThemeProvider>
      <AdminAuthProvider>
        <Outlet />
      </AdminAuthProvider>
    </AdminThemeProvider>
  );
}
