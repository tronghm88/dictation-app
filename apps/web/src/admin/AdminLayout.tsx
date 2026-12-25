import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../app/auth/AuthContext';
import { useAdminAuth } from './AdminAuthContext';
import { useAdminReportCount } from './useAdminReportCount';
import { Icon } from './ui/Icon';
import type { IconName } from './ui/Icon';
import { useAdminTheme } from './ui/AdminTheme';
import styles from './AdminLayout.module.css';

const SIDEBAR_KEY = 'dictation.admin.sidebar';
const EDITOR_PATH = /^\/admin\/library\/[^/]+\/edit\/?$/;

const LINKS: { to: string; label: string; icon: IconName }[] = [
  { to: '/admin/dashboard', label: 'Tổng quan', icon: 'home' },
  { to: '/admin/jobs', label: 'Hàng đợi xử lý', icon: 'clock' },
  { to: '/admin/users', label: 'Người dùng', icon: 'users' },
  { to: '/admin/library', label: 'Thư viện', icon: 'book' },
  { to: '/admin/imports', label: 'Nhập từ YouTube', icon: 'listVideo' },
  { to: '/admin/suggestions', label: 'Đề xuất', icon: 'bulb' },
  { to: '/admin/categories', label: 'Chủ đề', icon: 'tag' },
  { to: '/admin/reports', label: 'Báo lỗi bài học', icon: 'flag' },
];

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

/**
 * Admin shell (design-system/dictation-admin/MASTER.md §4; fast 20261220-192028): sidebar
 * navigation that collapses to icons, and a topbar with the current page, the theme switch and
 * the admin's email.
 */
export function AdminLayout() {
  const { session } = useAdminAuth();
  const { logout } = useAuth();
  const navigate = useNavigate();
  // one sign-out for both sessions (fast 20261225-074000)
  const signOut = async () => {
    await logout();
    void navigate('/login', { replace: true });
  };
  const reports = useAdminReportCount();
  const { theme, toggleTheme } = useAdminTheme();
  const { pathname } = useLocation();
  const [collapsedPref, setCollapsed] = useState(readCollapsed);
  // The lesson editor needs the full width (spec 005 R10: two columns of 480px and 720px), so the
  // sidebar starts collapsed there; the admin may still open it. Not remembered.
  const inEditor = EDITOR_PATH.test(pathname);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const collapsed = inEditor ? !editorExpanded : collapsedPref;
  const current = LINKS.find((l) => pathname === l.to || pathname.startsWith(`${l.to}/`));

  const toggleSidebar = () => {
    if (inEditor) {
      setEditorExpanded((e) => !e);
      return;
    }
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? 'expanded' : 'collapsed');
      } catch {
        // Storage off: the choice lasts for this visit only.
      }
      return !c;
    });
  };

  return (
    <div className={styles.shell} data-collapsed={collapsed ? 'true' : 'false'}>
      <aside className={styles.sidebar} aria-label="Thanh bên quản trị" id="admin-sidebar">
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            D
          </span>
          <span className={styles.brandText}>
            Dictation
            <small>Quản trị</small>
          </span>
        </div>
        <nav className={styles.nav} aria-label="Quản trị">
          <p className={styles.navLabel}>Quản lý</p>
          {LINKS.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              title={link.label}
              className={({ isActive }) => (isActive ? `${styles.link} ${styles.active}` : styles.link)}
            >
              <Icon name={link.icon} />
              <span className={styles.label}>{link.label}</span>
              {link.to === '/admin/reports' && reports.open > 0 && (
                <span className={styles.count} data-testid="open-reports">
                  <span aria-hidden="true">{reports.open}</span>
                  <span className={styles.srOnly}>({reports.open} báo cáo đang mở)</span>
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className={styles.sidebarFoot}>
          <Link to="/videos" className={styles.link} title="Về trang học">
            <Icon name="book" />
            <span className={styles.label}>Về trang học</span>
          </Link>
          <button type="button" className={styles.link} onClick={() => void signOut()} title="Đăng xuất">
            <Icon name="logout" />
            <span className={styles.label}>Đăng xuất</span>
          </button>
        </div>
      </aside>

      <div className={styles.content}>
        <header className={styles.topbar}>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Thu gọn thanh bên"
            aria-controls="admin-sidebar"
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            <Icon name="panel" />
          </button>
          <nav className={styles.crumbs} aria-label="Vị trí">
            <span>Quản trị</span>
            {current && (
              <>
                <span aria-hidden="true">/</span>
                <span aria-current="page" className={styles.crumbCurrent}>
                  {current.label}
                </span>
              </>
            )}
          </nav>
          <div className={styles.spacer} />
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Đổi giao diện sáng / tối"
            aria-pressed={theme === 'dark'}
            onClick={toggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          {session && (
            <span className={styles.user}>
              <span className={styles.avatar} aria-hidden="true">
                {session.email.slice(0, 1).toUpperCase()}
              </span>
              <span className={styles.who}>{session.email}</span>
            </span>
          )}
        </header>
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
