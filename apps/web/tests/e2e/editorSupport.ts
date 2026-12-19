// Spec 005 e2e support: an in-memory moderator backend (route interception) with the shapes of
// packages/contracts/openapi.yaml — `/me/role`, `/moderation/lessons/{videoId}*`,
// `/moderation/reports*`, and the learner lesson with `timelineVersion` (FR-032). Paths it does
// not know fall through to the FakeBackend of support.ts (sessions, attempts, refresh).
import { devices } from '@playwright/test';
import type { Browser, Page, Route } from '@playwright/test';
import type { components } from '@dictation/contracts';
import { FakeBackend, VIDEO_ID, prepare } from './support';
import type { Segment } from './support';

type Schemas = components['schemas'];
export type EditorSentence = Schemas['EditorSentence'];
export type EditorWord = Schemas['EditorWord'];
export type EditorConfig = Schemas['EditorConfig'];
export type TimelineSaveRequest = Schemas['TimelineSaveRequest'];
export type SegmentReport = Schemas['SegmentReport'];
export type SegmentReportGroupCore = Schemas['SegmentReportGroupCore'];
export type ReportStatusRequest = Schemas['ReportStatusRequest'];

export const NOW = '2026-12-19T08:00:00.000Z';
export const EDITOR_CONFIG: EditorConfig = {
  longSentenceS: 15,
  longSentenceWords: 25,
  silenceS: 2,
  gapS: 3,
  nudgeS: 0.1,
  minWordS: 0.05,
};

/** Sentence ids of the editor lessons (uuid v4 shape). */
export const SID = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Words spread over `[start, end]`: each word takes 80 % of its slot, so there is no long silence. */
export function spreadWords(text: string, start: number, end: number): EditorWord[] {
  const words = text.split(' ');
  const slot = (end - start) / words.length;
  return words.map((w, i) => ({
    w,
    start: r3(start + i * slot + 0.05 * slot),
    end: r3(start + i * slot + 0.85 * slot),
    score: 0.9,
  }));
}

export function sentence(n: number, start: number, end: number, words: EditorWord[], openReports = 0): EditorSentence {
  return { id: SID(n), idx: n - 1, start, end, words, translationPending: false, openReports };
}

/** A report group of the moderator view (`SegmentReportGroup`): the core plus one report. */
export interface StoredReport extends SegmentReport {
  group: Omit<SegmentReportGroupCore, 'count' | 'latestAt'>;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const problem = (route: Route, status: number, code: string, extra: object = {}) =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type: `urn:dictation:problem:${code}`, title: code, status, code, ...extra }),
  });

/** One server for every browser context of a test (the moderator and the learner). */
export class EditorBackend {
  /** Learner side: sessions, attempts, progress, refresh (support.ts). */
  readonly learner: FakeBackend;
  title = 'Small talk';
  durationS: number;
  version = 0;
  sentences: EditorSentence[];
  reports: StoredReport[] = [];
  /** Bodies of `PUT /moderation/lessons/{id}/timeline` and `PUT /moderation/reports/{id}/status`. */
  timelinePuts: TimelineSaveRequest[] = [];
  statusPuts: Array<{ reportId: string; body: ReportStatusRequest }> = [];
  /** Bodies of `PUT /progress/{videoId}` (the learner's position, with `timelineVersion`). */
  progressPuts: Array<Record<string, unknown>> = [];
  /** Delay of the learner's lesson GET once the timeline changed (to see the reload notice). */
  reloadDelayMs = 0;
  private seq = 100;

  constructor(sentences: EditorSentence[], durationS = 60) {
    this.sentences = sentences;
    this.durationS = durationS;
    this.learner = new FakeBackend(this.learnerSegments());
  }

  /** The active sentences as the learner's lesson has them (text = the words). */
  private learnerSegments(): Segment[] {
    return this.sentences.map((s, i) => ({
      id: s.id,
      idx: i,
      start: s.start,
      end: s.end,
      text: s.words.map((w) => w.w).join(' '),
      editedText: null,
      translationVi: null,
      lowConfidenceWordIdx: [],
      properNouns: [],
      vocab: [],
    }));
  }

  editorLesson(): Schemas['EditorLesson'] {
    return {
      video: {
        id: VIDEO_ID,
        source: 'youtube',
        youtubeId: 'abcdefghijk',
        durationS: this.durationS,
        title: this.title,
        cefrLevel: 'B1',
        categoryId: null,
        tags: [],
        levelEstimate: null,
        infoUpdatedAt: null,
      },
      timeline: {
        version: this.version,
        savedAt: this.version === 0 ? null : NOW,
        savedBy: this.version === 0 ? null : 'Minh',
        sentences: this.sentences,
      },
      config: EDITOR_CONFIG,
    };
  }

  private nextId() {
    this.seq += 1;
    return SID(this.seq);
  }

  private reportCount() {
    const open = this.reports.filter((r) => r.status === 'open');
    const byVideo: Record<string, number> = {};
    for (const r of open) byVideo[r.group.videoId] = (byVideo[r.group.videoId] ?? 0) + 1;
    return { open: open.length, byVideo };
  }

  /** `GET /moderation/reports`: groups by sentence (newest first), reports of the asked status. */
  private reportPage(status: string) {
    const groups = new Map<string, StoredReport[]>();
    for (const r of this.reports.filter((x) => x.status === status)) {
      const list = groups.get(r.group.segmentId) ?? [];
      list.push(r);
      groups.set(r.group.segmentId, list);
    }
    const items = [...groups.values()].map((list) => {
      const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        ...sorted[0]!.group,
        count: sorted.length,
        latestAt: sorted[0]!.createdAt,
        reports: sorted.map(({ group: _group, ...report }) => report),
      };
    });
    items.sort((a, b) => b.latestAt.localeCompare(a.latestAt));
    return { items, page: 1, total: items.length };
  }

  async handle(route: Route, moderator: boolean) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    const body = (request.postData() ? JSON.parse(request.postData() ?? '{}') : {}) as Record<string, unknown>;
    const lessonBase = `/moderation/lessons/${VIDEO_ID}`;

    if (method === 'GET' && path === '/me/role') return json(route, 200, { isModerator: moderator });
    if (path.startsWith('/moderation/') && !moderator) return problem(route, 403, 'not_moderator');
    if (method === 'GET' && path === '/moderation/reports/count') return json(route, 200, this.reportCount());
    if (method === 'GET' && path === '/moderation/reports')
      return json(route, 200, this.reportPage(url.searchParams.get('status') ?? 'open'));
    const status = /^\/moderation\/reports\/([^/]+)\/status$/.exec(path);
    if (method === 'PUT' && status) {
      const report = this.reports.find((r) => r.id === status[1]);
      if (!report) return problem(route, 404, 'not_found');
      const req = body as unknown as ReportStatusRequest;
      this.statusPuts.push({ reportId: report.id, body: req });
      report.status = req.status;
      report.statusNote = req.note;
      report.statusChangedAt = NOW;
      const { group: _group, ...row } = report;
      return json(route, 200, row);
    }
    if (method === 'GET' && path === lessonBase) return json(route, 200, this.editorLesson());
    if (method === 'GET' && path === `${lessonBase}/history`) return json(route, 200, { versions: [] });
    if (method === 'PUT' && path === `${lessonBase}/timeline`) {
      const req = body as unknown as TimelineSaveRequest;
      this.timelinePuts.push(req);
      if (req.baseVersion !== this.version) {
        return problem(route, 409, 'timeline_conflict', { savedAt: NOW, savedBy: 'Minh' });
      }
      // Like the api: a sentence keeps its id while its content is unchanged; others get new ids.
      const before = new Map(this.sentences.map((s) => [s.id, s]));
      this.sentences = req.sentences.map((s, i) => {
        const old = s.id ? before.get(s.id) : undefined;
        const same =
          old !== undefined &&
          old.start === s.start &&
          old.end === s.end &&
          JSON.stringify(old.words.map((w) => w.w)) === JSON.stringify(s.words.map((w) => w.w));
        return {
          id: same ? old.id : this.nextId(),
          idx: i,
          start: s.start,
          end: s.end,
          words: s.words,
          translationPending: false,
          openReports: same ? old.openReports : 0,
        };
      });
      this.version += 1;
      this.learner.segments = this.learnerSegments();
      this.learner.currentSegmentIdx = Math.min(this.learner.currentSegmentIdx, this.sentences.length - 1);
      const changed = this.sentences.filter((s) => !before.has(s.id)).length;
      return json(route, 200, {
        version: this.version,
        summary: { unchanged: this.sentences.length - changed, changed: 0, added: changed, retired: 0 },
        sentences: this.sentences,
      });
    }
    // The Info tab's choices (moderators): the library filters.
    if (method === 'GET' && path === '/library/filters') return json(route, 200, { categories: [], levels: [], tags: [] });
    if (method === 'GET' && path === `/videos/${VIDEO_ID}/lesson`) {
      if (this.version > 0 && this.reloadDelayMs > 0) await new Promise((r) => setTimeout(r, this.reloadDelayMs));
      const lesson = this.learner.lesson();
      return json(route, 200, {
        ...lesson,
        video: { ...lesson.video, title: this.title, origin: 'library', canCorrect: false },
        timelineVersion: this.version,
      });
    }
    if (method === 'PUT' && path === `/progress/${VIDEO_ID}`) {
      this.progressPuts.push(body);
      // FR-032: a position saved against an older timeline is refused; the client reloads.
      if (typeof body.timelineVersion === 'number' && body.timelineVersion !== this.version) {
        return problem(route, 409, 'lesson_updated', { timelineVersion: this.version });
      }
    }
    return route.fallback();
  }
}

/** A signed-in learner (moderator or not) on a 1440 px desktop window. */
export async function openUser(browser: Browser, backend: EditorBackend, moderator: boolean) {
  const context = await browser.newContext({ ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } });
  await prepare(context, backend.learner);
  // Registered last, so it runs first; unknown paths fall back to the FakeBackend.
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => backend.handle(route, moderator),
  );
  const page = await context.newPage();
  return { context, page };
}

export const editorUrl = (search = '') => `/videos/${VIDEO_ID}/edit${search}`;
/** The sentence list of the Timeline section and one of its rows. */
export const sentenceList = (page: Page) => page.getByRole('listbox', { name: 'Danh sách câu' });
export const row = (page: Page, text: string) => sentenceList(page).getByRole('option').filter({ hasText: text });
