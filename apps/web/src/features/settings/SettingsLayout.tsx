import { NavLink, Outlet } from 'react-router';
import styles from './settings.module.css';

const tabClass = ({ isActive }: { isActive: boolean }) =>
  isActive ? `${styles.tab} ${styles.tabActive}` : styles.tab;

/** Settings section with its own sub-navigation. */
export function SettingsLayout() {
  return (
    <section>
      <h1>Cài đặt</h1>
      <nav aria-label="Mục cài đặt" className={styles.tabs}>
        <NavLink to="/settings/workers" className={tabClass}>
          Worker
        </NavLink>
        <NavLink to="/settings/language" className={tabClass}>
          Ngôn ngữ báo cáo
        </NavLink>
        <NavLink to="/settings/profile" className={tabClass}>
          Hồ sơ
        </NavLink>
      </nav>
      <Outlet />
    </section>
  );
}
