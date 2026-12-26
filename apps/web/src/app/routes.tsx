import { Navigate } from 'react-router';
import type { RouteObject } from 'react-router';
import { LoginPage } from '../features/settings/LoginPage';
import { SignupPage } from '../features/signup/SignupPage';
import { LanguagePage } from '../features/settings/LanguagePage';
import { ProfilePage } from '../features/settings/ProfilePage';
import { SettingsLayout } from '../features/settings/SettingsLayout';
import { WorkersPage } from '../features/settings/WorkersPage';
import { LessonPage } from '../features/lesson/LessonPage';
import { VideoListPage } from '../features/videos/VideoListPage';
import { LibraryCategoryPage } from '../features/library/LibraryCategoryPage';
import { LibraryPage } from '../features/library/LibraryPage';
import { ListeningLayout } from '../features/listening/ListeningLayout';
import { NotebookPage } from '../features/notebook/NotebookPage';
import { HomePage } from '../features/home/HomePage';
import { FlashcardsPage } from '../features/flashcards/FlashcardsPage';
import { RequireAuth } from './auth/RequireAuth';
import { AppLayout } from './layout/AppLayout';
import { ReportsPage } from '../features/reports/ReportsPage';
import { StatsPage } from '../features/stats/StatsPage';
import { StreakPage } from '../features/streak/StreakPage';
import { NotFoundPage } from './pages/PlaceholderPage';
import { adminEditorRoutes } from '../admin/editorRoutes';

const admin = () => import('../admin');

/** Lesson editor (spec 005 R10): its own lazy chunk; the api allows only moderators. */
const lessonEditor = () => import('../features/lesson-editor/EditorPage');
/** Reports view of moderators (spec 005 T077): lazy, next to the editor chunk. */
const moderationReports = () => import('../features/lesson-editor/ReportsPage');

/**
 * Admin area (spec 003 US3–US7): its own lazy chunk, its own session (cookie) and layout. It has
 * no sign-in page of its own (fast 20261225-074000); the learner header links here for admins.
 */
const adminRoute: RouteObject = {
  path: '/admin',
  lazy: async () => ({ Component: (await admin()).AdminRoot }),
  children: [
    { index: true, element: <Navigate to="/admin/dashboard" replace /> },
    // the old admin sign-in address: the guard of the dashboard leads to the one sign-in page
    { path: 'login', element: <Navigate to="/admin/dashboard" replace /> },
    {
      lazy: async () => ({ Component: (await admin()).RequireAdmin }),
      children: [
        {
          lazy: async () => ({ Component: (await admin()).AdminLayout }),
          children: [
            { path: 'dashboard', lazy: async () => ({ Component: (await admin()).DashboardPage }) },
            { path: 'jobs', lazy: async () => ({ Component: (await admin()).JobsPage }) },
            { path: 'users', lazy: async () => ({ Component: (await admin()).UsersPage }) },
            { path: 'library', lazy: async () => ({ Component: (await admin()).LibraryPage }) },
            {
              path: 'library/:id',
              lazy: async () => ({ Component: (await admin()).LibraryLessonPage }),
            },
            { path: 'imports', lazy: async () => ({ Component: (await admin()).ImportsPage }) },
            { path: 'imports/:id', lazy: async () => ({ Component: (await admin()).ImportPage }) },
            { path: 'categories', lazy: async () => ({ Component: (await admin()).CategoriesPage }) },
            { path: 'suggestions', lazy: async () => ({ Component: (await admin()).SuggestionsPage }) },
            {
              path: 'suggestions/:id',
              lazy: async () => ({ Component: (await admin()).SuggestionPage }),
            },
            ...adminEditorRoutes,
          ],
        },
      ],
    },
  ],
};

/** Route table, shared by the browser router and the memory router used in tests. */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  { path: '/signup', element: <SignupPage /> },
  adminRoute,
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/',
        element: <AppLayout />,
        children: [
          { index: true, element: <HomePage /> },
          {
            element: <ListeningLayout />,
            children: [
              { path: 'videos', element: <VideoListPage /> },
              { path: 'library', element: <LibraryPage /> },
              { path: 'library/:categoryId', element: <LibraryCategoryPage /> },
            ],
          },
          { path: 'videos/:videoId', element: <LessonPage /> },
          {
            path: 'videos/:videoId/edit',
            lazy: async () => ({ Component: (await lessonEditor()).EditorPage }),
          },
          {
            path: 'moderation/reports',
            lazy: async () => ({ Component: (await moderationReports()).ReportsPage }),
          },
          { path: 'notebook', element: <NotebookPage /> },
          { path: 'flashcards', element: <FlashcardsPage /> },
          { path: 'stats', element: <StatsPage /> },
          { path: 'streak', element: <StreakPage /> },
          { path: 'reports', element: <ReportsPage /> },
          {
            path: 'settings',
            element: <SettingsLayout />,
            children: [
              { index: true, element: <Navigate to="workers" replace /> },
              { path: 'workers', element: <WorkersPage /> },
              { path: 'language', element: <LanguagePage /> },
              { path: 'profile', element: <ProfilePage /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
