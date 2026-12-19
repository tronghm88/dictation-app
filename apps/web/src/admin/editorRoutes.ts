import type { RouteObject } from 'react-router';

/**
 * Admin routes of spec 005 US5 (T083), children of the admin layout route in `app/routes.tsx`:
 * the lesson editor and the reports view, each in its own lazy chunk (not in the admin chunk).
 */
export const adminEditorRoutes: RouteObject[] = [
  {
    path: 'library/:id/edit',
    lazy: async () => ({ Component: (await import('./AdminEditorPage')).AdminEditorPage }),
  },
  {
    path: 'reports',
    lazy: async () => ({ Component: (await import('./AdminReportsPage')).AdminReportsPage }),
  },
];
