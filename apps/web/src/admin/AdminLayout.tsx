import { NavLink, Outlet } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';
import styles from './admin.module.css';

export function AdminLayout() {
  const { session, logout } = useAdminAuth();
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.brand}>Dictation · Quản trị</span>
        <nav className={styles.nav} aria-label="Quản trị">
          <NavLink to="/admin/users" className={({ isActive }) => (isActive ? styles.navActive : undefined)}>
            Người dùng
          </NavLink>
          <NavLink
            to="/admin/library"
            className={({ isActive }) => (isActive ? styles.navActive : undefined)}
          >
            Thư viện
          </NavLink>
          <NavLink
            to="/admin/suggestions"
            className={({ isActive }) => (isActive ? styles.navActive : undefined)}
          >
            Đề xuất
          </NavLink>
          <NavLink
            to="/admin/categories"
            className={({ isActive }) => (isActive ? styles.navActive : undefined)}
          >
            Chủ đề
          </NavLink>
        </nav>
        <div>
          {session && <span className={styles.who}>{session.email}</span>}
          <button type="button" className="btn btn-secondary" onClick={() => void logout()}>
            Đăng xuất
          </button>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
}
