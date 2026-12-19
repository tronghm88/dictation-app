/**
 * Api adapter of the lesson editor and the reports view (spec 005 research R2, R10,
 * contracts/editor-api.md). Both route families take the same bodies and give the same answers,
 * so the editor components only see `EditorApi`:
 * - learner app: `createModeratorEditorApi(api)` → `/moderation/*` with the learner token;
 * - admin app (US5): an admin implementation over `/admin/library/{videoId}/editor` and
 *   `/admin/reports` with the admin session cookie, which also offers `restore`.
 */
import type { components } from '@dictation/contracts';
import type { ApiClient } from '../../api';
import { isApiError, problemCode, problemMember } from '../../api';

type Schemas = components['schemas'];
export type EditorLesson = Schemas['EditorLesson'];
export type EditorVideo = Schemas['EditorVideo'];
export type EditorSentence = Schemas['EditorSentence'];
export type EditorConfig = Schemas['EditorConfig'];
export type InfoSaveRequest = Schemas['InfoSaveRequest'];
export type TimelineSaveRequest = Schemas['TimelineSaveRequest'];
export type TimelineSaveResponse = Schemas['TimelineSaveResponse'];
export type TimelineRestoreRequest = Schemas['TimelineRestoreRequest'];
export type TimelineHistory = Schemas['TimelineHistory'];
export type TimelineVersion = Schemas['TimelineVersion'];
export type ApiTimelineProblem = Schemas['TimelineProblem'];
export type SegmentReportStatus = Schemas['SegmentReportStatus'];
export type ReportStatusRequest = Schemas['ReportStatusRequest'];
export type SegmentReportCore = Schemas['SegmentReportCore'];
export type SegmentReport = Schemas['SegmentReport'];
export type SegmentReportCount = Schemas['SegmentReportCount'];

/** One reports page; `R` is the report row of the caller (the admin's rows add name and email). */
export interface ReportPage<R extends SegmentReportCore = SegmentReport> {
  items: Array<Schemas['SegmentReportGroupCore'] & { reports: R[] }>;
  page: number;
  total: number;
}

/** Choices of the Info tab (spec 005 FR-012): the categories and existing tags it can offer. */
export interface InfoOptions {
  categories: Array<Schemas['Category']>;
  tags: string[];
}

export interface ReportQuery {
  /** Without a status the api lists open reports only. */
  status?: SegmentReportStatus;
  videoId?: string;
  page?: number;
}

export interface EditorApi<R extends SegmentReportCore = SegmentReport> {
  /** Which route family; the admin one also has `restore` and the full history view. */
  readonly kind: 'moderator' | 'admin';
  /** `GET {base}`: the lesson with word timings, its timeline version and the editor limits. */
  load(videoId: string, signal?: AbortSignal): Promise<EditorLesson>;
  /** `PUT {base}/info`; `409 info_conflict`, `422 invalid_title|invalid_tags`, `404 category_not_found`. */
  saveInfo(videoId: string, body: InfoSaveRequest): Promise<EditorVideo>;
  /**
   * Categories and existing tags for the Info tab. Optional: without it the tab offers only the
   * lesson's own category and no tag suggestions.
   */
  infoOptions?(signal?: AbortSignal): Promise<InfoOptions>;
  /** `PUT {base}/timeline`; `409 timeline_conflict`, `422 invalid_timeline`, `413 payload_too_large`. */
  saveTimeline(videoId: string, body: TimelineSaveRequest): Promise<TimelineSaveResponse>;
  /** `GET {base}/history`, newest first. */
  history(videoId: string, signal?: AbortSignal): Promise<TimelineHistory>;
  /** Admin only (FR-027): a new version equal to an older one. */
  restore?(videoId: string, body: TimelineRestoreRequest): Promise<TimelineSaveResponse>;
  /** `GET {reports}`: groups by sentence, newest first, 50 per page. */
  reports(query?: ReportQuery, signal?: AbortSignal): Promise<ReportPage<R>>;
  /** `GET {reports}/count`: open reports, in total and per lesson (button badges, FR-009). */
  reportCount(signal?: AbortSignal): Promise<SegmentReportCount>;
  /** `PUT {reports}/{reportId}/status`. */
  setReportStatus(reportId: string, body: ReportStatusRequest): Promise<R>;
  /**
   * Link to the stored audio of an audio lesson, for the editor's player. Optional: without it the
   * player uses the learner api (`GET /videos/{id}/audio`, learner token).
   */
  getAudioUrl?(videoId: string): Promise<{ url: string }>;
}

/** The editor over the moderator routes (learner token; `403 not_moderator` once the role is gone). */
export function createModeratorEditorApi(api: ApiClient): EditorApi {
  return {
    kind: 'moderator',
    load: (videoId, signal) => api.get('/moderation/lessons/{videoId}', { params: { videoId }, signal }),
    saveInfo: (videoId, body) => api.put('/moderation/lessons/{videoId}/info', { params: { videoId }, body }),
    // No moderator category list exists: the library filters hold every category and tag used by
    // a readable library lesson (a category without any lesson is not offered).
    infoOptions: async (signal) => {
      const f = await api.get('/library/filters', { signal });
      return { categories: f.categories, tags: f.tags };
    },
    saveTimeline: (videoId, body) =>
      api.put('/moderation/lessons/{videoId}/timeline', { params: { videoId }, body }),
    history: (videoId, signal) =>
      api.get('/moderation/lessons/{videoId}/history', { params: { videoId }, signal }),
    reports: (query = {}, signal) =>
      api.get('/moderation/reports', {
        query: { status: query.status, videoId: query.videoId, page: query.page },
        signal,
      }),
    reportCount: (signal) => api.get('/moderation/reports/count', { signal }),
    setReportStatus: (reportId, body) =>
      api.put('/moderation/reports/{reportId}/status', { params: { reportId }, body }),
  };
}

/** How an editor call failed, for the messages of contracts/ui-text.md. */
export type EditorFailure =
  | { kind: 'timeline_conflict'; savedAt: string; savedBy: string }
  | { kind: 'info_conflict'; savedAt: string }
  | { kind: 'invalid_timeline'; problems: ApiTimelineProblem[] }
  /** "Bạn không còn quyền sửa bài học." */
  | { kind: 'not_moderator' }
  /** "Bài học này không còn tồn tại." */
  | { kind: 'not_found' }
  | { kind: 'other'; code: string | undefined; status: number | undefined };

/** Reads a failed editor call (an `ApiError` from either client). */
export function editorFailure(err: unknown): EditorFailure {
  const code = problemCode(err);
  const str = (name: string) => {
    const v = problemMember(err, name);
    return typeof v === 'string' ? v : '';
  };
  switch (code) {
    case 'timeline_conflict':
      return { kind: 'timeline_conflict', savedAt: str('savedAt'), savedBy: str('savedBy') };
    case 'info_conflict':
      return { kind: 'info_conflict', savedAt: str('savedAt') };
    case 'invalid_timeline': {
      const problems = problemMember(err, 'problems');
      return { kind: 'invalid_timeline', problems: Array.isArray(problems) ? (problems as ApiTimelineProblem[]) : [] };
    }
    case 'not_moderator':
      return { kind: 'not_moderator' };
    case 'not_found':
      return { kind: 'not_found' };
  }
  if (isApiError(err) && err.status === 404) return { kind: 'not_found' };
  return { kind: 'other', code, status: isApiError(err) ? err.status : undefined };
}
