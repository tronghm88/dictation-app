import { Navigate } from 'react-router';
import type { RouteObject } from 'react-router';
import { LoginPage } from '../features/settings/LoginPage';
import { SettingsLayout } from '../features/settings/SettingsLayout';
import { WorkersPage } from '../features/settings/WorkersPage';
import { VideoListPage } from '../features/videos/VideoListPage';
import { RequireAuth } from './auth/RequireAuth';
import { AppLayout } from './layout/AppLayout';
import { NotFoundPage, PlaceholderPage } from './pages/PlaceholderPage';

/** Route table, shared by the browser router and the memory router used in tests. */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/',
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to="/videos" replace /> },
          { path: 'videos', element: <VideoListPage /> },
          // The lesson page is built in T075.
          { path: 'videos/:videoId', element: <PlaceholderPage title="Bài học" /> },
          { path: 'notebook', element: <PlaceholderPage title="Sổ từ vựng" /> },
          { path: 'flashcards', element: <PlaceholderPage title="Thẻ ghi nhớ" /> },
          { path: 'stats', element: <PlaceholderPage title="Thống kê" /> },
          { path: 'streak', element: <PlaceholderPage title="Chuỗi ngày học" /> },
          { path: 'reports', element: <PlaceholderPage title="Báo cáo" /> },
          {
            path: 'settings',
            element: <SettingsLayout />,
            children: [
              { index: true, element: <Navigate to="workers" replace /> },
              { path: 'workers', element: <WorkersPage /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
