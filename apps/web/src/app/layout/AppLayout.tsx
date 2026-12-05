import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { NAV_ITEMS } from './navItems';
import styles from './AppLayout.module.css';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  isActive ? `${styles.link} ${styles.active}` : styles.link;

/**
 * Desktop-first shell: a side navigation on wide screens. Below 768px the same nav becomes a
 * bottom bar (one nav landmark, re-positioned by CSS).
 */
export function AppLayout() {
  const { logout } = useAuth();

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">
        Bỏ qua đến nội dung
      </a>
      <header className={styles.header}>
        <span className={styles.brand}>Dictation</span>
        <button type="button" className="btn btn-secondary" onClick={() => void logout()}>
          Đăng xuất
        </button>
      </header>
      <nav className={styles.nav} aria-label="Điều hướng chính">
        <ul className={styles.list}>
          {NAV_ITEMS.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className={linkClass}>
                <span className={styles.icon} aria-hidden="true">
                  {item.icon}
                </span>
                <span className={styles.labelFull}>{item.label}</span>
                <span className={styles.labelShort} aria-hidden="true">
                  {item.shortLabel}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main-content" className={styles.main} tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
