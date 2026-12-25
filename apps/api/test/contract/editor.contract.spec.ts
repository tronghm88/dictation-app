/* eslint-disable @typescript-eslint/no-explicit-any -- the fake Prisma client is untyped on purpose */
import type { Video } from '@prisma/client';
import { type AppConfig, loadConfig } from '../../src/common/config/config';
import { effectiveLearnerConfig } from '../../src/common/config/learner-config';
import type { PrismaService } from '../../src/common/db/prisma.service';
import { ProblemException } from '../../src/common/http/problem';
import type { AuditService } from '../../src/audit/audit.service';
import { LessonEditorService } from '../../src/lesson-editor/lesson-editor.service';
import { SegmentReportsService } from '../../src/lesson-editor/reports.service';
import { TimelineWriter } from '../../src/lesson-editor/timeline-writer';
import type { LessonDto } from '../../src/lessons/lessons.service';
import { RoleController } from '../../src/me/role.controller';
import { PracticeService } from '../../src/practice/practice.service';
import { toVideoDto } from '../../src/videos/videos.service';
import { validateResponse } from './openapi-validator';

/**
 * Spec 005 T085: the moderator routes and the learner deltas against packages/contracts/openapi.yaml
 * (contracts/editor-api.md). The answers are produced by the real services and controllers over a
 * small in-memory fake of the Prisma client, so the DTO mapping code is what is checked; the
 * Testcontainers integration specs (lesson-editor*.spec.ts, moderation-reports.spec.ts,
 * moderator-role.spec.ts) check the same routes end to end. Admin routes: admin.contract.spec.ts
 * and admin-editor.contract.spec.ts.
 */

const LIBRARY = '0193b6a0-0000-7000-8000-00000000000a';
const MOD = '0193b6a0-0000-7000-8000-00000000000b';
const LEARNER = '0193b6a0-0000-7000-8000-00000000000c';
const ADMIN = '0193b6a0-0000-7000-8000-00000000000d';
const VIDEO = '0193b6a0-0000-7000-8000-000000000101';
const OWN_VIDEO = '0193b6a0-0000-7000-8000-000000000102';
const SEG1 = '0193b6a0-0000-7000-8000-000000000201';
const SEG2 = '0193b6a0-0000-7000-8000-000000000202';
const REPORT1 = '0193b6a0-0000-7000-8000-000000000301';
const REPORT2 = '0193b6a0-0000-7000-8000-000000000302';
const CATEGORY = '0193b6a0-0000-7000-8000-000000000401';
const T0 = new Date('2026-12-19T08:00:00Z');
const T1 = new Date('2026-12-19T09:30:00Z');

const config: AppConfig = loadConfig({
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'contract-test-secret-0123456789abcdef',
  LIBRARY_ENABLED: 'true',
});
const libraryOff: AppConfig = { ...config, library: { enabled: false } };

const RAW_WORDS = [
  { w: 'Hello', start: 1.25, end: 1.6, score: 0.98 },
  { w: 'there.', start: 1.65, end: 2.1, score: 0.91 },
  { w: 'How', start: 3.0, end: 3.2, score: 0.95 },
  { w: 'are', start: 3.25, end: 3.4, score: 0.93 },
  { w: 'you?', start: 3.45, end: 3.9, score: 0.2 },
];

const segmentRows = [
  {
    id: SEG1,
    idx: 0,
    start: 1.2,
    end: 2.2,
    words: null,
    wordFrom: 0,
    wordTo: 1,
    enrichPending: false,
    properNouns: [],
  },
  {
    id: SEG2,
    idx: 1,
    start: 2.9,
    end: 4.0,
    words: null,
    wordFrom: 2,
    wordTo: 4,
    enrichPending: false,
    properNouns: [],
  },
];

const users: Record<
  string,
  {
    id: string;
    kind: string;
    status: string;
    libraryAccess: boolean;
    role: 'learner' | 'moderator';
    displayName: string | null;
    email: string;
  }
> = {
  [LIBRARY]: {
    id: LIBRARY,
    kind: 'library',
    status: 'active',
    libraryAccess: false,
    role: 'learner',
    displayName: null,
    email: 'library@system.invalid',
  },
  [MOD]: {
    id: MOD,
    kind: 'learner',
    status: 'active',
    libraryAccess: false,
    role: 'moderator',
    displayName: 'Minh',
    email: 'minh@example.com',
  },
  [LEARNER]: {
    id: LEARNER,
    kind: 'learner',
    status: 'active',
    libraryAccess: true,
    role: 'learner',
    displayName: null,
    email: 'an.nguyen@gmail.com',
  },
};

const editorVideoRow = {
  id: VIDEO,
  source: 'youtube' as const,
  youtubeId: 'dQw4w9WgXcQ',
  durationS: 612.4,
  title: 'A short talk',
  cefrLevel: 'B1' as const,
  categoryId: CATEGORY,
  tags: ['travel'],
  levelEstimate: { level: 'B2', confidence: 0.7, reasons: ['Long sentences', 'Idioms'], hardWords: [] },
  infoUpdatedAt: T0,
  timelineVersion: 3,
  timelineSavedAt: T1,
  timelineSavedByAdminId: null,
  timelineSavedByUserId: MOD,
};

const reportRow = (
  id: string,
  segmentId: string,
  createdAt: Date,
  user: { displayName: string | null; email: string },
) => ({
  id,
  kind: 'wrong_answer' as const,
  note: 'The last word is "you"',
  createdAt,
  status: 'open' as const,
  statusNote: null,
  statusChangedAt: null,
  segmentId,
  videoId: VIDEO,
  snapshotText: 'How are you?',
  snapshotStart: 2.9,
  user,
});

/** A small fake of the Prisma client: just the calls the services under test make. */
function fakePrisma(overrides: Record<string, any> = {}): any {
  const db: any = {
    user: {
      findFirst: jest.fn(async () => ({ id: LIBRARY })),
      findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        (where.id.in as string[]).map((id) => users[id]).filter(Boolean),
      ),
    },
    admin: {
      findMany: jest.fn(async () => [{ id: ADMIN, email: 'admin@example.com' }]),
      findUnique: jest.fn(async () => null),
    },
    video: {
      findFirst: jest.fn(async () => editorVideoRow),
      findUniqueOrThrow: jest.fn(async () => editorVideoRow),
      update: jest.fn(async ({ data }: any) => ({ ...editorVideoRow, ...data, infoUpdatedAt: T1 })),
    },
    libraryCategory: { count: jest.fn(async () => 1) },
    segment: {
      findMany: jest.fn(async () => segmentRows),
      createMany: jest.fn(async () => ({ count: 0 })),
    },
    videoWords: { findUnique: jest.fn(async () => ({ data: RAW_WORDS })) },
    quizQuestionReport: { groupBy: jest.fn(async () => []) },
    segmentReport: {
      groupBy: jest.fn(async ({ by }: any) =>
        by[0] === 'segmentId'
          ? [{ segmentId: SEG2, _count: { _all: 2 } }]
          : [{ videoId: VIDEO, _count: { _all: 2 } }],
      ),
      findMany: jest.fn(async () => [
        reportRow(REPORT2, SEG2, T1, { displayName: null, email: 'an.nguyen@gmail.com' }),
        reportRow(REPORT1, SEG2, T0, { displayName: 'Minh', email: 'minh@example.com' }),
      ]),
      findFirst: jest.fn(async () => ({ id: REPORT1, status: 'open', videoId: VIDEO })),
      update: jest.fn(async ({ data }: any) => ({
        ...reportRow(REPORT1, SEG2, T0, { displayName: 'Minh', email: 'minh@example.com' }),
        status: data.status,
        statusNote: data.statusNote,
        statusChangedAt: data.statusChangedAt,
      })),
    },
    timelineVersion: {
      findMany: jest.fn(async () => [
        {
          version: 1,
          savedAt: T1,
          savedByAdminId: null,
          savedByUserId: MOD,
          restoredFrom: null,
          sentencesBefore: 2,
          sentencesAfter: 3,
          summary: {
            unchanged: 1,
            changed: 0,
            added: 2,
            retired: 1,
            splits: 1,
            merges: 0,
            deletes: 0,
            wordEdits: 0,
          },
        },
        {
          version: 0,
          savedAt: T0,
          savedByAdminId: null,
          savedByUserId: null,
          restoredFrom: null,
          sentencesBefore: 2,
          sentencesAfter: 2,
          summary: { unchanged: 2, changed: 0, added: 0, retired: 0 },
        },
      ]),
      create: jest.fn(async () => ({})),
    },
    job: { findFirst: jest.fn(async () => null), create: jest.fn(async () => ({})) },
    $queryRaw: jest.fn(async () => []),
    $executeRaw: jest.fn(async () => 0),
    ...overrides,
  };
  db.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return db;
}

const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
const moderator = { kind: 'moderator' as const, userId: MOD };

function editor(db: any): LessonEditorService {
  const prisma = db as PrismaService;
  return new LessonEditorService(prisma, new TimelineWriter(prisma, audit, config), audit, config);
}

/** The problem body the exception filter sends for a thrown `ProblemException`. */
async function problemOf(p: Promise<unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProblemException) return { status: err.getStatus(), body: err.toProblem() };
    throw err;
  }
  throw new Error('expected a ProblemException');
}

/** Asserts that `body` matches the contract, with readable errors. */
function expectValid(
  method: string,
  path: string,
  status: number,
  body: unknown,
  contentType?: string,
): void {
  const r = validateResponse(method, path, status, body, contentType);
  expect({
    path: `${method} ${path} ${status}`,
    errors: r.errors.map((e) => `${e.instancePath} ${e.message}`),
  }).toEqual({
    path: `${method} ${path} ${status}`,
    errors: [],
  });
}

const PROBLEM = 'application/problem+json';

describe('editor and reports api contract (spec 005 contracts/editor-api.md)', () => {
  describe('GET /me/role', () => {
    it('answers MyRole for a moderator, a learner and with the library off', async () => {
      const db = fakePrisma();
      for (const [cfg, userId, expected] of [
        [config, MOD, true],
        [config, LEARNER, false],
        [libraryOff, MOD, false],
      ] as const) {
        const body = await new RoleController(db, cfg).get(userId);
        expect(body).toEqual({ isModerator: expected, isAdmin: false });
        expectValid('GET', '/me/role', 200, body);
      }
      expect(validateResponse('GET', '/me/role', 200, { isModerator: true, userId: MOD }).valid).toBe(false);
    });
  });

  describe('GET /moderation/lessons/{videoId}', () => {
    it('answers EditorLesson with word timings, open reports, the saver name and the EDITOR_* config', async () => {
      const body = await editor(fakePrisma()).load(moderator, VIDEO);
      expectValid('GET', '/moderation/lessons/{videoId}', 200, body);
      expect(body.timeline.savedBy).toBe('Minh');
      expect(body.timeline.sentences[1]).toMatchObject({
        openReports: 2,
        words: expect.arrayContaining([{ w: 'you?', start: 3.45, end: 3.9, score: 0.2 }]),
      });
      expect(body.video.levelEstimate).toEqual({ level: 'B2', reasons: ['Long sentences', 'Idioms'] });
      expect(Object.keys(body.config).sort()).toEqual([
        'gapS',
        'longSentenceS',
        'longSentenceWords',
        'minWordS',
        'nudgeS',
        'silenceS',
      ]);
    });

    it('a never-edited lesson: version 0, savedAt and savedBy null', async () => {
      const db = fakePrisma();
      db.video.findFirst.mockResolvedValueOnce({
        ...editorVideoRow,
        timelineVersion: 0,
        timelineSavedAt: null,
        timelineSavedByUserId: null,
        levelEstimate: null,
        infoUpdatedAt: null,
      });
      const body = await editor(db).load(moderator, VIDEO);
      expect(body.timeline).toMatchObject({ version: 0, savedAt: null, savedBy: null });
      expectValid('GET', '/moderation/lessons/{videoId}', 200, body);
    });

    it('404 not_found for a lesson that is not a ready library lesson', async () => {
      const db = fakePrisma();
      db.video.findFirst.mockResolvedValueOnce(null);
      const { status, body } = await problemOf(editor(db).load(moderator, OWN_VIDEO));
      expect(status).toBe(404);
      expect(body.code).toBe('not_found');
      expectValid('GET', '/moderation/lessons/{videoId}', 404, body, PROBLEM);
    });
  });

  describe('PUT /moderation/lessons/{videoId}/info', () => {
    const info = {
      baseUpdatedAt: T0.toISOString(),
      title: '  A better title ',
      cefrLevel: 'B2',
      categoryId: CATEGORY,
      tags: ['Travel', 'daily life'],
    };

    it('200 answers EditorVideo', async () => {
      const db = fakePrisma({ $queryRaw: jest.fn(async () => [{ id: VIDEO }]) });
      const body = await editor(db).saveInfo(moderator, VIDEO, info);
      expect(body.title).toBe('A better title');
      expectValid('PUT', '/moderation/lessons/{videoId}/info', 200, body);
    });

    it('409 info_conflict { savedAt }', async () => {
      const db = fakePrisma({ $queryRaw: jest.fn(async () => [{ id: VIDEO }]) });
      const { status, body } = await problemOf(
        editor(db).saveInfo(moderator, VIDEO, { ...info, baseUpdatedAt: null }),
      );
      expect(status).toBe(409);
      expect(body).toMatchObject({ code: 'info_conflict', savedAt: T0.toISOString() });
      expectValid('PUT', '/moderation/lessons/{videoId}/info', 409, body, PROBLEM);
    });

    it('422 invalid_title, 422 validation_error and 404 category_not_found', async () => {
      const bad = await problemOf(editor(fakePrisma()).saveInfo(moderator, VIDEO, { ...info, title: '   ' }));
      expect(bad).toMatchObject({ status: 422, body: { code: 'invalid_title' } });
      expectValid('PUT', '/moderation/lessons/{videoId}/info', 422, bad.body, PROBLEM);

      const schema = await problemOf(editor(fakePrisma()).saveInfo(moderator, VIDEO, { ...info, extra: 1 }));
      expect(schema.status).toBe(422);
      expectValid('PUT', '/moderation/lessons/{videoId}/info', 422, schema.body, PROBLEM);

      const db = fakePrisma({ libraryCategory: { count: jest.fn(async () => 0) } });
      const missing = await problemOf(editor(db).saveInfo(moderator, VIDEO, info));
      expect(missing).toMatchObject({ status: 404, body: { code: 'category_not_found' } });
      expectValid('PUT', '/moderation/lessons/{videoId}/info', 404, missing.body, PROBLEM);
    });
  });

  describe('PUT /moderation/lessons/{videoId}/timeline', () => {
    const locked = (timelineVersion: number) => [
      {
        id: VIDEO,
        userId: LIBRARY,
        durationS: 612.4,
        timelineVersion,
        timelineSavedAt: T1,
        timelineSavedByAdminId: null,
        timelineSavedByUserId: MOD,
        removedAt: null,
        status: 'ready',
      },
    ];
    const split = {
      baseVersion: 3,
      sentences: [
        { id: SEG1, start: 1.2, end: 2.2, words: [RAW_WORDS[0], RAW_WORDS[1]] },
        { start: 2.9, end: 3.22, words: [RAW_WORDS[2]] },
        { start: 3.22, end: 4.0, words: [RAW_WORDS[3], { ...RAW_WORDS[4]!, w: 'you' }] },
      ],
    };

    it('200 answers TimelineSaveResponse', async () => {
      const after = [
        segmentRows[0],
        {
          id: '0193b6a0-0000-7000-8000-000000000203',
          idx: 1,
          start: 2.9,
          end: 3.22,
          words: [{ ...RAW_WORDS[2], score: 0.95 }],
          wordFrom: 2,
          wordTo: 2,
          enrichPending: true,
        },
        {
          id: '0193b6a0-0000-7000-8000-000000000204',
          idx: 2,
          start: 3.22,
          end: 4.0,
          words: [{ ...RAW_WORDS[3] }, { w: 'you', start: 3.45, end: 3.9, score: null }],
          wordFrom: 3,
          wordTo: 4,
          enrichPending: true,
        },
      ];
      const db = fakePrisma({ $queryRaw: jest.fn(async () => locked(3)) });
      db.segment.findMany.mockResolvedValueOnce(segmentRows).mockResolvedValueOnce(after);
      db.segmentReport.groupBy.mockResolvedValue([]);
      const body = await editor(db).saveTimeline(moderator, VIDEO, split);
      expect(body.version).toBe(4);
      expect(body.summary).toMatchObject({ unchanged: 1, added: 2, retired: 1 });
      expectValid('PUT', '/moderation/lessons/{videoId}/timeline', 200, body);
    });

    it('409 timeline_conflict { savedAt, savedBy } with the saver name for a moderator', async () => {
      const db = fakePrisma({ $queryRaw: jest.fn(async () => locked(5)) });
      const { status, body } = await problemOf(editor(db).saveTimeline(moderator, VIDEO, split));
      expect(status).toBe(409);
      expect(body).toMatchObject({ code: 'timeline_conflict', savedAt: T1.toISOString(), savedBy: 'Minh' });
      expectValid('PUT', '/moderation/lessons/{videoId}/timeline', 409, body, PROBLEM);
      expect(
        validateResponse(
          'PUT',
          '/moderation/lessons/{videoId}/timeline',
          409,
          { ...body, savedBy: undefined },
          PROBLEM,
        ).valid,
      ).toBe(false);
    });

    it('422 invalid_timeline { problems: [{ index, code, detail }] }', async () => {
      const db = fakePrisma({ $queryRaw: jest.fn(async () => locked(3)) });
      const overlap = {
        baseVersion: 3,
        sentences: [{ ...split.sentences[0]!, end: 3.1 }, split.sentences[1]!],
      };
      const { status, body } = await problemOf(editor(db).saveTimeline(moderator, VIDEO, overlap));
      expect(status).toBe(422);
      expect(body.code).toBe('invalid_timeline');
      expect((body.problems as Array<{ code: string }>).map((p) => p.code)).toContain('overlap');
      expectValid('PUT', '/moderation/lessons/{videoId}/timeline', 422, body, PROBLEM);

      const db2 = fakePrisma({ $queryRaw: jest.fn(async () => locked(3)) });
      const empty = await problemOf(
        editor(db2).saveTimeline(moderator, VIDEO, { baseVersion: 3, sentences: [] }),
      );
      expect(empty.body).toMatchObject({
        code: 'invalid_timeline',
        problems: [{ index: 0, code: 'no_sentences' }],
      });
      expectValid('PUT', '/moderation/lessons/{videoId}/timeline', 422, empty.body, PROBLEM);

      // a problem without index, or with an unknown code, breaks the contract
      const broken = { ...body, problems: [{ code: 'overlap', detail: 'x' }] };
      expect(
        validateResponse('PUT', '/moderation/lessons/{videoId}/timeline', 422, broken, PROBLEM).valid,
      ).toBe(false);
      const unknown = { ...body, problems: [{ index: 0, code: 'silence', detail: 'x' }] };
      expect(
        validateResponse('PUT', '/moderation/lessons/{videoId}/timeline', 422, unknown, PROBLEM).valid,
      ).toBe(false);
    });

    it('422 validation_error when the body does not match the schema', async () => {
      const { status, body } = await problemOf(
        editor(fakePrisma()).saveTimeline(moderator, VIDEO, { baseVersion: -1, sentences: [] }),
      );
      expect(status).toBe(422);
      expectValid('PUT', '/moderation/lessons/{videoId}/timeline', 422, body, PROBLEM);
    });
  });

  describe('GET /moderation/lessons/{videoId}/history', () => {
    it('answers TimelineHistory, newest first; version 0 has savedBy null', async () => {
      const body = await editor(fakePrisma()).history(moderator, VIDEO);
      expect(body.versions.map((v) => [v.version, v.savedBy])).toEqual([
        [1, 'Minh'],
        [0, null],
      ]);
      expectValid('GET', '/moderation/lessons/{videoId}/history', 200, body);
    });
  });

  describe('reports', () => {
    const service = (db: any, cfg: AppConfig = config) => new SegmentReportsService(db, audit, cfg);

    it('GET /moderation/reports answers SegmentReportPage with reporterLabel only (FR-034)', async () => {
      const db = fakePrisma({
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([{ segmentId: SEG2 }])
          .mockResolvedValueOnce([{ total: 1 }]),
      });
      db.segment.findMany.mockResolvedValueOnce([
        { id: SEG2, idx: 1, retiredAt: null, video: { title: 'A short talk' } },
      ]);
      const body = await service(db).list('moderator', {});
      expect(body.items[0]!.reports.map((r) => r.reporterLabel)).toEqual(['a***@gmail.com', 'Minh']);
      expectValid('GET', '/moderation/reports', 200, body);
      expect(JSON.stringify(body)).not.toMatch(/an\.nguyen@gmail\.com|minh@example\.com/);

      // the admin shape (reporterEmail) is not allowed on the moderator route
      const adminDb = fakePrisma({
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([{ segmentId: SEG2 }])
          .mockResolvedValueOnce([{ total: 1 }]),
      });
      adminDb.segment.findMany.mockResolvedValueOnce([
        { id: SEG2, idx: 1, retiredAt: null, video: { title: 'A short talk' } },
      ]);
      const admin = await service(adminDb).list('admin', {});
      expect(admin.items[0]!.reports[0]).toMatchObject({ reporterEmail: 'an.nguyen@gmail.com' });
      expect(validateResponse('GET', '/moderation/reports', 200, admin).valid).toBe(false);
    });

    it('GET /moderation/reports: an empty page', async () => {
      const db = fakePrisma({
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ total: 0 }]),
      });
      const body = await service(db).list('moderator', { status: 'resolved', page: '2' });
      expect(body).toEqual({ items: [], page: 2, total: 0 });
      expectValid('GET', '/moderation/reports', 200, body);
    });

    it('GET /moderation/reports 400 on a bad query', async () => {
      const { status, body } = await problemOf(service(fakePrisma()).list('moderator', { status: 'closed' }));
      expect(status).toBe(400);
      expectValid('GET', '/moderation/reports', 400, body, PROBLEM);
    });

    it('GET /moderation/reports/count answers SegmentReportCount', async () => {
      const body = await service(fakePrisma()).count();
      expect(body).toEqual({ open: 2, byVideo: { [VIDEO]: 2 } });
      expectValid('GET', '/moderation/reports/count', 200, body);
      expect(
        validateResponse('GET', '/moderation/reports/count', 200, { open: 0, byVideo: { [VIDEO]: 0 } }).valid,
      ).toBe(false);
    });

    it('PUT /moderation/reports/{reportId}/status answers SegmentReport; 404 and 422 problems', async () => {
      const body = await service(fakePrisma()).setStatus(moderator, REPORT1, {
        status: 'resolved',
        note: ' Fixed in v4 ',
      });
      expect(body).toMatchObject({ status: 'resolved', statusNote: 'Fixed in v4', reporterLabel: 'Minh' });
      expectValid('PUT', '/moderation/reports/{reportId}/status', 200, body);

      const db = fakePrisma();
      db.segmentReport.findFirst.mockResolvedValueOnce(null);
      const missing = await problemOf(
        service(db).setStatus(moderator, REPORT2, { status: 'open', note: null }),
      );
      expect(missing).toMatchObject({ status: 404, body: { code: 'not_found' } });
      expectValid('PUT', '/moderation/reports/{reportId}/status', 404, missing.body, PROBLEM);

      const invalid = await problemOf(
        service(fakePrisma()).setStatus(moderator, REPORT1, { status: 'resolved' }),
      );
      expect(invalid.status).toBe(422);
      expectValid('PUT', '/moderation/reports/{reportId}/status', 422, invalid.body, PROBLEM);
    });

    it('GET /videos: openReports on library lessons for moderators only (FR-009)', async () => {
      const row = (id: string, userId: string): Video =>
        ({
          id,
          userId,
          source: 'youtube',
          youtubeId: 'dQw4w9WgXcQ',
          audioSha256: null,
          audioKey: null,
          audioBytes: null,
          sourceName: null,
          title: 'A short talk',
          durationS: 612.4,
          status: 'ready',
          lastError: null,
          pipelineVersion: null,
          createdAt: T0,
          updatedAt: T0,
          origin: 'learner',
          movedFromUserId: null,
          removedAt: null,
          categoryId: null,
          cefrLevel: 'B1',
          tags: [],
          levelEstimate: null,
          uploadKey: null,
          timelineVersion: 3,
          timelineSavedAt: T1,
          timelineSavedByAdminId: null,
          timelineSavedByUserId: MOD,
          infoUpdatedAt: null,
          quizState: null,
          quizRecreateCount: 0,
          learnerCategoryId: null,
        }) as Video;
      const videos = [row(VIDEO, LIBRARY), row(OWN_VIDEO, MOD)];
      // the same merge as VideosController.list
      const listFor = async (userId: string) => {
        const open = await service(fakePrisma()).openReportsForModerator(userId, videos);
        return videos.map((v) => {
          const dto = toVideoDto(v, userId);
          const n = open?.get(v.id);
          return n === undefined ? dto : { ...dto, openReports: n };
        });
      };
      const forModerator = await listFor(MOD);
      expect(forModerator.map((v) => (v as { openReports?: number }).openReports)).toEqual([2, undefined]);
      expectValid('GET', '/videos', 200, forModerator);
      const forLearner = await listFor(LEARNER);
      expect(forLearner.some((v) => 'openReports' in v)).toBe(false);
      expectValid('GET', '/videos', 200, forLearner);
    });
  });

  describe('learner deltas', () => {
    it('GET /videos/{id}/lesson carries timelineVersion; the Lesson schema has no word timings', () => {
      const video = toVideoDto(
        {
          id: VIDEO,
          userId: LIBRARY,
          source: 'youtube',
          youtubeId: 'dQw4w9WgXcQ',
          title: 't',
          durationS: 10,
          status: 'ready',
          lastError: null,
          createdAt: T0,
          cefrLevel: null,
          tags: [],
          levelEstimate: null,
        } as unknown as Video,
        LEARNER,
      );
      const lesson: LessonDto = {
        video,
        segments: [
          {
            id: SEG1,
            idx: 0,
            start: 1.2,
            end: 2.2,
            text: 'Hello there.',
            editedText: null,
            translationVi: null,
            lowConfidenceWordIdx: [],
            properNouns: [],
            vocab: [],
          },
        ],
        progress: { currentSegmentIdx: 0, openAttempt: null },
        segmentStatus: [{ segmentId: SEG1, status: 'none' }],
        segmentScore: [null],
        config: effectiveLearnerConfig({}, config.defaults),
        timelineVersion: 3,
      };
      expect(validateResponse('GET', '/videos/{id}/lesson', 200, lesson).valid).toBe(true);
      expect(
        validateResponse('GET', '/videos/{id}/lesson', 200, { ...lesson, timelineVersion: -1 }).valid,
      ).toBe(false);
    });

    it('409 lesson_updated { timelineVersion } on PUT /progress/{videoId} and the attempt routes (FR-032)', async () => {
      const db = fakePrisma();
      db.video.findFirst.mockResolvedValue({ id: VIDEO, status: 'ready', timelineVersion: 4 });
      const practice = new PracticeService(db, config, {} as never, {} as never);
      const { status, body } = await problemOf(practice.saveLessonProgress(LEARNER, VIDEO, 0, 3));
      expect(status).toBe(409);
      expect(body).toMatchObject({ code: 'lesson_updated', timelineVersion: 4 });
      for (const [method, path] of [
        ['PUT', '/progress/{videoId}'],
        ['POST', '/attempts'],
        ['PATCH', '/attempts/{id}'],
        ['POST', '/attempts/{id}/finish'],
      ] as const) {
        expectValid(method, path, 409, body, PROBLEM);
        const { timelineVersion: _v, ...noVersion } = body;
        expect(validateResponse(method, path, 409, noVersion, PROBLEM).valid).toBe(false);
      }
    });
  });
});
