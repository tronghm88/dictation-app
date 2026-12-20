import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import './fonts';
import './admin-theme.css';

export type AdminThemeName = 'light' | 'dark';

const STORAGE_KEY = 'dictation.admin.theme';

function readTheme(): AdminThemeName {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

interface AdminThemeValue {
  theme: AdminThemeName;
  toggleTheme: () => void;
}

const AdminThemeContext = createContext<AdminThemeValue | null>(null);

/**
 * Admin theme root (MASTER.md §1): light by default, dark as the admin's choice, remembered on
 * the device. Only this element carries the theme, so the learner app is never affected.
 */
export function AdminThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<AdminThemeName>(readTheme);
  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Private mode or storage off: the choice lasts for this visit only.
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);
  return (
    <AdminThemeContext.Provider value={value}>
      <div data-admin-theme={theme}>{children}</div>
    </AdminThemeContext.Provider>
  );
}

export function useAdminTheme(): AdminThemeValue {
  const value = useContext(AdminThemeContext);
  if (!value) throw new Error('useAdminTheme must be used inside AdminThemeProvider');
  return value;
}
