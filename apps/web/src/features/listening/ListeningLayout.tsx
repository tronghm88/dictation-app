// "Luyện nghe" (fast 20261217-223000): the library and the learner's own lessons as two tabs.
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet } from 'react-router';
import { useApi } from '../../app/auth/AuthContext';
import { canSeeLibrary, limitsQueryKey } from '../videos/videosQuery';
import styles from './listening.module.css';

const tabClass = ({ isActive }: { isActive: boolean }) =>
  isActive ? `${styles.tab} ${styles.tabActive}` : styles.tab;

export function ListeningLayout() {
  const api = useApi();
  const limits = useQuery({ queryKey: limitsQueryKey, queryFn: () => api.getLimits() });

  return (
    <div className={styles.page}>
      <h1>Luyện nghe</h1>
      {canSeeLibrary(limits.data) && (
        <nav className={styles.tabs} aria-label="Luyện nghe">
          <NavLink to="/library" className={tabClass}>
            Thư viện
          </NavLink>
          <NavLink to="/videos" className={tabClass}>
            File của tôi
          </NavLink>
        </nav>
      )}
      <Outlet />
    </div>
  );
}
