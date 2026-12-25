import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useLocation } from 'react-router';
import { mySettingsQueryKey } from '../../features/settings/settingsQuery';
import { canSeeLibrary, limitsQueryKey } from '../../features/videos/videosQuery';
import { useApi, useAuth } from '../auth/AuthContext';
import { useOpenReportCount } from '../reportCount';
import { useRole } from '../role';
import { MODERATOR_REPORTS_ITEM, NAV_ITEMS } from './navItems';
import type { NavItem } from './navItems';
import styles from './AppLayout.module.css';

const isActive = (item: NavItem, pathname: string) =>
  [item.to, item.libraryTo].some((path) => path && (pathname === path || pathname.startsWith(`${path}/`)));

/**
 * Desktop-first shell: a side navigation on wide screens. Below 768px the same nav becomes a
 * bottom bar (one nav landmark, re-positioned by CSS).
 */
export function AppLayout() {
  const { logout } = useAuth();
  const api = useApi();
  const { pathname } = useLocation();
  // "Luyện nghe" opens the library tab when this learner can see the library (spec 004 FR-038c).
  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });
  const libraryVisible = canSeeLibrary(limits.data);
  // the learner's name (fast 20261219-113633); no greeting when none is set
  const settings = useQuery({ queryKey: mySettingsQueryKey, queryFn: () => api.get('/me/settings') });
  const name = settings.data?.name;
  // "Báo lỗi bài học" with the open report count, for moderators only (spec 005 T077).
  const { isModerator, isAdmin } = useRole();
  const openReports = useOpenReportCount(isModerator);
  const items = isModerator
    ? NAV_ITEMS.flatMap((item) => (item.to === '/settings' ? [MODERATOR_REPORTS_ITEM, item] : [item]))
    : NAV_ITEMS;

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">
        Bỏ qua đến nội dung
      </a>
      <header className={styles.header}>
        <span className={styles.brand}>Dictation</span>
        <div className={styles.headerEnd}>
          {name && <span className={styles.greeting}>Xin chào, {name}</span>}
          {isAdmin && (
            <Link to="/admin/dashboard" className={`btn btn-secondary ${styles.adminLink}`}>
              Quản trị
            </Link>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => void logout()}>
            Đăng xuất
          </button>
        </div>
      </header>
      <nav className={styles.nav} aria-label="Điều hướng chính">
        <ul className={styles.list}>
          {items.map((item) => {
            const active = isActive(item, pathname);
            const badge = item === MODERATOR_REPORTS_ITEM && openReports > 0 ? openReports : 0;
            return (
              <li key={item.to}>
                <Link
                  to={(libraryVisible && item.libraryTo) || item.to}
                  className={active ? `${styles.link} ${styles.active}` : styles.link}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className={styles.icon} aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className={styles.labelFull}>{item.label}</span>
                  <span className={styles.labelShort} aria-hidden="true">
                    {item.shortLabel}
                  </span>
                  {badge > 0 && (
                    <span className={styles.badge} data-testid="nav-open-reports">
                      <span aria-hidden="true">{badge}</span>
                      <span className={styles.srOnly}>({badge} báo cáo)</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <main id="main-content" className={styles.main} tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
