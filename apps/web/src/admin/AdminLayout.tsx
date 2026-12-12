import { Outlet } from 'react-router';
import { useAdminAuth } from './AdminAuthContext';
import styles from './admin.module.css';

export function AdminLayout() {
  const { session, logout } = useAdminAuth();
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.brand}>Dictation · Quản trị</span>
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
