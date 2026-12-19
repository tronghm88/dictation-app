import { useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { LessonEditor } from '../features/lesson-editor/EditorPage';
import { TEXT } from '../features/lesson-editor/editorText';
import { DesktopOnly, useIsDictationCapable } from '../features/lesson/DesktopOnly';
import { useAdminAuth } from './AdminAuthContext';
import { adminReportCountKey, createAdminEditorApi } from './adminEditorApi';
import { libraryQueryKey } from './LibraryPage';

/**
 * Route `/admin/library/:id/edit` (spec 005 US5, T083): the same lesson editor as moderators,
 * over the admin routes (session cookie) and with the history and restore of the admin. Loaded
 * in its own chunk. Desktop only, like the moderator route.
 */
export function AdminEditorPage() {
  const { id = '' } = useParams();
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const api = useMemo(() => createAdminEditorApi(client), [client]);
  const capable = useIsDictationCapable();
  const backTo = `/admin/library/${encodeURIComponent(id)}`;

  // Saves change the title, level, category and tags shown by the library pages.
  useEffect(
    () => () => {
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
      void queryClient.invalidateQueries({ queryKey: adminReportCountKey });
    },
    [queryClient],
  );

  if (!capable) {
    return <DesktopOnly title={TEXT.desktopOnly} text={null} link={{ to: backTo, label: '← Về bài học' }} />;
  }
  return <LessonEditor api={api} videoId={id} backTo={backTo} />;
}
