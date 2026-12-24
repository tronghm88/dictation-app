/**
 * Admin implementation of the lesson editor api (spec 005 US5, T082; contracts/editor-api.md):
 * `/admin/library/{videoId}/editor*`, `/admin/library/{videoId}/audio`, `/admin/reports*` and the
 * spec 007 quiz routes (`/admin/quiz-questions*`, `/admin/quiz-reports*`) with
 * the admin session cookie. Same bodies and answers as the moderator routes, plus `restore`
 * (FR-027); admin report rows add `reporterName` and `reporterEmail` (FR-034).
 */
import type { components } from '@dictation/contracts';
import type {
  EditorApi,
  EditorLesson,
  EditorQuiz,
  EditorQuizQuestion,
  EditorVideo,
  InfoOptions,
  QuizEditorApi,
  QuizRecreateAccepted,
  QuizReportPage,
  ReportPage,
  SegmentReportCount,
  TimelineHistory,
  TimelineSaveResponse,
} from '../features/lesson-editor/editorApi';
import type { AdminCategory, AdminClient } from './adminClient';

export type AdminSegmentReport = components['schemas']['AdminSegmentReport'];
export type AdminQuizReport = components['schemas']['AdminQuizReport'];
export type AdminEditorApi = EditorApi<AdminSegmentReport> & QuizEditorApi<AdminQuizReport>;
type AudioUrl = components['schemas']['AudioUrl'];

/** Query key of the open report count of the admin (nav and library badges). */
export const adminReportCountKey = ['admin', 'reports', 'count'] as const;

export function createAdminEditorApi(client: AdminClient): AdminEditorApi {
  const base = (videoId: string) => `/library/${encodeURIComponent(videoId)}/editor`;
  return {
    kind: 'admin',
    load: (videoId) => client.get<EditorLesson>(base(videoId)),
    saveInfo: (videoId, body) => client.put<EditorVideo>(`${base(videoId)}/info`, body),
    // The admin may choose any category, also one without lessons (unlike moderators).
    infoOptions: async (): Promise<InfoOptions> => {
      const [categories, tags] = await Promise.all([
        client.get<{ items: AdminCategory[] }>('/categories'),
        client.get<{ items: string[] }>('/tags'),
      ]);
      return { categories: categories.items.map(({ id, name }) => ({ id, name })), tags: tags.items };
    },
    saveTimeline: (videoId, body) => client.put<TimelineSaveResponse>(`${base(videoId)}/timeline`, body),
    history: (videoId) => client.get<TimelineHistory>(`${base(videoId)}/history`),
    restore: (videoId, body) => client.post<TimelineSaveResponse>(`${base(videoId)}/restore`, body),
    reports: (query = {}) =>
      client.get<ReportPage<AdminSegmentReport>>('/reports', {
        status: query.status,
        videoId: query.videoId,
        page: query.page,
      }),
    reportCount: () => client.get<SegmentReportCount>('/reports/count'),
    setReportStatus: (reportId, body) =>
      client.put<AdminSegmentReport>(`/reports/${encodeURIComponent(reportId)}/status`, body),
    quiz: (videoId) => client.get<EditorQuiz>(`${base(videoId)}/quiz`),
    editQuizQuestion: (questionId, body) =>
      client.put<EditorQuizQuestion>(`/quiz-questions/${encodeURIComponent(questionId)}`, body),
    removeQuizQuestion: (questionId) => client.delete(`/quiz-questions/${encodeURIComponent(questionId)}`),
    recreateQuiz: (videoId) => client.post<QuizRecreateAccepted>(`${base(videoId)}/quiz/recreate`),
    quizReports: (query = {}) =>
      client.get<QuizReportPage<AdminQuizReport>>('/quiz-reports', {
        status: query.status,
        videoId: query.videoId,
        page: query.page,
      }),
    setQuizReportStatus: (reportId, status) =>
      client.put<AdminQuizReport>(`/quiz-reports/${encodeURIComponent(reportId)}/status`, { status }),
    // A short-lived link to a library audio lesson, with the admin session (never a learner token).
    getAudioUrl: (videoId) => client.get<AudioUrl>(`/library/${encodeURIComponent(videoId)}/audio`),
  };
}
