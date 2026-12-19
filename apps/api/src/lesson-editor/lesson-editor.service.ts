import { Inject, Injectable } from '@nestjs/common';
import { type Cefr, Prisma } from '@prisma/client';
import type { DiffSummary } from '@dictation/timeline';
import { categoryExists, categoryNotFound } from '../admin/admin-library.service';
import { auditDetail, AuditService, type LessonInfoChanges } from '../audit/audit.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { normaliseTags } from '../library/tags';
import { editableLessonWhere, editorSentences, lessonNotFound, saverLabels, UUID } from './editor-data';
import type {
  EditorActor,
  EditorLessonDto,
  EditorVideoDto,
  InfoSaveIn,
  TimelineHistoryDto,
  TimelineRestoreIn,
  TimelineSaveIn,
  TimelineSaveResultDto,
} from './editor-types';
import { TimelineWriter } from './timeline-writer';

const CEFR: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/** At most 20,000 words per lesson in one save (research R6). */
const MAX_WORDS = 20_000;

/**
 * `TimelineSaveRequest` of packages/contracts/openapi.yaml as JSON Schema 2020-12. Word text
 * length and whitespace are checked by the timeline rules (`422 invalid_timeline`), not here.
 */
const EDITOR_WORD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['w', 'start', 'end', 'score'],
  properties: {
    w: { type: 'string', minLength: 1 },
    start: { type: 'number', minimum: 0 },
    end: { type: 'number', minimum: 0 },
    score: { type: ['number', 'null'], minimum: 0, maximum: 1 },
  },
} as const;

export const TIMELINE_SAVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['baseVersion', 'sentences'],
  properties: {
    baseVersion: { type: 'integer', minimum: 0 },
    sentences: {
      type: 'array',
      maxItems: 2000,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['start', 'end', 'words'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          start: { type: 'number' },
          end: { type: 'number' },
          words: { type: 'array', maxItems: 200, items: EDITOR_WORD_SCHEMA },
        },
      },
    },
  },
} as const;

/** `TimelineRestoreRequest` as JSON Schema 2020-12. */
export const TIMELINE_RESTORE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['version', 'baseVersion'],
  properties: {
    version: { type: 'integer', minimum: 0 },
    baseVersion: { type: 'integer', minimum: 0 },
  },
} as const;

/** Longest lesson title after trimming (FR-013). */
const MAX_TITLE = 200;

/**
 * `InfoSaveRequest` as JSON Schema 2020-12. Title length and the tag rules are checked after
 * trimming and normalising (`422 invalid_title`, `422 invalid_tags`); the schema only bounds the
 * raw input.
 */
export const INFO_SAVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['baseUpdatedAt', 'title', 'cefrLevel', 'categoryId', 'tags'],
  properties: {
    baseUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
    title: { type: 'string', maxLength: 1000 },
    cefrLevel: { enum: [...CEFR, null] },
    categoryId: { type: ['string', 'null'], format: 'uuid' },
    tags: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 200 } },
  },
} as const;

const SUMMARY_KEYS = ['unchanged', 'changed', 'added', 'retired', 'splits', 'merges', 'deletes', 'wordEdits'] as const;

/**
 * The lesson editor (spec 005 US2, research R2). Actor-agnostic: the moderator routes and the
 * admin editor routes (US5) call the same methods with their `EditorActor`; only the "saved by"
 * label depends on who reads it (FR-034a). Library lessons only (`404 not_found` otherwise).
 */
@Injectable()
export class LessonEditorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: TimelineWriter,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `GET {base}`: the lesson with word timings (research R4), open report counts and the config. */
  async load(actor: EditorActor, videoId: string): Promise<EditorLessonDto> {
    const video = await this.findLesson(videoId);
    const saver = { adminId: video.timelineSavedByAdminId, userId: video.timelineSavedByUserId };
    const [label, sentences] = await Promise.all([
      saverLabels(this.prisma, [saver], actor.kind),
      editorSentences(this.prisma, video.id),
    ]);
    const { longSentenceS, longSentenceWords, silenceS, gapS, nudgeS, minWordS } = this.config.editor;
    return {
      video: toVideoDto(video),
      timeline: {
        version: video.timelineVersion,
        savedAt: video.timelineSavedAt?.toISOString() ?? null,
        savedBy: label(saver),
        sentences,
      },
      config: { longSentenceS, longSentenceWords, silenceS, gapS, nudgeS, minWordS },
    };
  }

  /**
   * `PUT {base}/info` (FR-012, FR-013; the rules of spec 004 FR-033, FR-034 moved from the removed
   * `PUT /admin/library/{id}/meta`). Title trimmed, 1–200 characters (`422 invalid_title`); tags
   * normalised (`422 invalid_tags`); unknown category → `404 category_not_found`. Under a row lock:
   * when the lesson's `info_updated_at` is set and is not `baseUpdatedAt`, someone saved since the
   * editor loaded → `409 info_conflict { savedAt }`, nothing written. Writes only the changed
   * fields and `info_updated_at`, with one `lesson_info_set` audit row of `[old, new]` pairs; no
   * write and no audit row when nothing changed. Never touches the timeline (FR-010).
   */
  async saveInfo(actor: EditorActor, videoId: string, body: unknown): Promise<EditorVideoDto> {
    const input = validateBody<InfoSaveIn>(INFO_SAVE_SCHEMA, body, 422);
    const title = input.title.trim();
    if (title.length === 0 || title.length > MAX_TITLE) {
      throw new ProblemException(422, {
        code: 'invalid_title',
        detail: `The title must have 1 to ${MAX_TITLE} characters.`,
      });
    }
    const tags = normaliseTags(input.tags);
    if (!UUID.test(videoId)) throw lessonNotFound();
    const libraryId = await libraryAccountId(this.prisma);
    if (input.categoryId !== null && !(await categoryExists(this.prisma, input.categoryId))) throw categoryNotFound();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id::text FROM videos
          WHERE id = ${videoId}::uuid AND user_id = ${libraryId}::uuid AND removed_at IS NULL AND status = 'ready'
          FOR UPDATE`;
        if (locked.length === 0) throw lessonNotFound();
        const current = await tx.video.findUniqueOrThrow({ where: { id: videoId }, select: VIDEO_SELECT });
        const savedAt = current.infoUpdatedAt;
        const base = input.baseUpdatedAt === null ? null : new Date(input.baseUpdatedAt).getTime();
        if (savedAt !== null && savedAt.getTime() !== base) {
          throw new ProblemException(409, {
            code: 'info_conflict',
            detail: 'The lesson information was changed by someone else since you opened it.',
            savedAt: savedAt.toISOString(),
          });
        }

        const changes: LessonInfoChanges = {};
        const data: Prisma.VideoUpdateInput = {};
        if (current.title !== title) {
          changes.title = [current.title, title];
          data.title = title;
        }
        if (current.cefrLevel !== input.cefrLevel) {
          changes.cefrLevel = [current.cefrLevel, input.cefrLevel];
          data.cefrLevel = input.cefrLevel;
        }
        if (current.categoryId !== input.categoryId) {
          changes.categoryId = [current.categoryId, input.categoryId];
          data.category = input.categoryId === null ? { disconnect: true } : { connect: { id: input.categoryId } };
        }
        if (current.tags.join('\n') !== tags.join('\n')) {
          changes.tags = [current.tags, tags];
          data.tags = tags;
        }
        if (Object.keys(changes).length === 0) return toVideoDto(current);

        const updated = await tx.video.update({
          where: { id: videoId },
          data: { ...data, infoUpdatedAt: new Date() },
          select: VIDEO_SELECT,
        });
        await this.audit.record(
          {
            kind: 'lesson_info_set',
            outcome: 'success',
            ...(actor.kind === 'admin' ? { adminId: actor.adminId } : { actorUserId: actor.userId }),
            ip: actor.ip,
            detail: auditDetail.lessonInfoSet(videoId, changes),
          },
          tx,
        );
        return toVideoDto(updated);
      });
    } catch (err) {
      // the category was deleted meanwhile
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === 'P2003' || err.code === 'P2025' || err.code === 'P2018')
      ) {
        throw categoryNotFound();
      }
      throw err;
    }
  }

  /** `PUT {base}/timeline` (research R6). Body: `TimelineSaveRequest`; `422 validation_error` when it does not match. */
  async saveTimeline(actor: EditorActor, videoId: string, body: unknown): Promise<TimelineSaveResultDto> {
    const input = validateBody<TimelineSaveIn>(TIMELINE_SAVE_SCHEMA, body, 422);
    const words = input.sentences.reduce((n, s) => n + s.words.length, 0);
    if (words > MAX_WORDS) {
      throw new ProblemException(422, {
        code: 'validation_error',
        title: 'Invalid request body',
        errors: [{ path: '/sentences', message: `must have at most ${MAX_WORDS} words in total`, keyword: 'maxWords' }],
      });
    }
    return this.writer.save(actor, videoId, input);
  }

  /**
   * `POST /admin/library/{videoId}/editor/restore` (FR-027, research R11): admin only, no moderator
   * route. The snapshot of `version` is saved as a new version with `restoredFrom` (same lock,
   * `409 timeline_conflict`, validation and enrich job as a save; audit `timeline_restore`).
   * Body: `TimelineRestoreRequest`; `422 validation_error` when it does not match; unknown
   * version → `404 not_found`.
   */
  async restore(
    actor: Extract<EditorActor, { kind: 'admin' }>,
    videoId: string,
    body: unknown,
  ): Promise<TimelineSaveResultDto> {
    const input = validateBody<TimelineRestoreIn>(TIMELINE_RESTORE_SCHEMA, body, 422);
    return this.writer.restore(actor, videoId, input.baseVersion, input.version);
  }

  /** `GET {base}/history`: saved versions, newest first (research R11). */
  async history(actor: EditorActor, videoId: string): Promise<TimelineHistoryDto> {
    const video = await this.findLesson(videoId);
    const rows = await this.prisma.timelineVersion.findMany({
      where: { videoId: video.id },
      orderBy: { version: 'desc' },
      select: {
        version: true,
        savedAt: true,
        savedByAdminId: true,
        savedByUserId: true,
        restoredFrom: true,
        summary: true,
        sentencesBefore: true,
        sentencesAfter: true,
      },
    });
    const savers = rows.map((r) => ({ adminId: r.savedByAdminId, userId: r.savedByUserId }));
    const label = await saverLabels(this.prisma, savers, actor.kind);
    return {
      versions: rows.map((r, i) => ({
        version: r.version,
        savedAt: r.savedAt.toISOString(),
        savedBy: label(savers[i]!),
        restoredFrom: r.restoredFrom,
        summary: toSummary(r.summary),
        sentencesBefore: r.sentencesBefore,
        sentencesAfter: r.sentencesAfter,
      })),
    };
  }

  private async findLesson(videoId: string) {
    if (!UUID.test(videoId)) throw lessonNotFound();
    const video = await this.prisma.video.findFirst({
      where: editableLessonWhere(videoId, await libraryAccountId(this.prisma)),
      select: {
        ...VIDEO_SELECT,
        timelineVersion: true,
        timelineSavedAt: true,
        timelineSavedByAdminId: true,
        timelineSavedByUserId: true,
      },
    });
    if (!video) throw lessonNotFound();
    return video;
  }
}

/** The columns of `EditorVideo`. */
const VIDEO_SELECT = {
  id: true,
  source: true,
  youtubeId: true,
  durationS: true,
  title: true,
  cefrLevel: true,
  categoryId: true,
  tags: true,
  levelEstimate: true,
  infoUpdatedAt: true,
} as const satisfies Prisma.VideoSelect;

function toVideoDto(v: {
  id: string;
  source: EditorVideoDto['source'];
  youtubeId: string | null;
  durationS: number | null;
  title: string | null;
  cefrLevel: Cefr | null;
  categoryId: string | null;
  tags: string[];
  levelEstimate: Prisma.JsonValue | null;
  infoUpdatedAt: Date | null;
}): EditorVideoDto {
  return {
    id: v.id,
    source: v.source,
    youtubeId: v.youtubeId,
    durationS: v.durationS,
    title: v.title,
    cefrLevel: v.cefrLevel,
    categoryId: v.categoryId,
    tags: v.tags,
    levelEstimate: levelEstimateOf(v.levelEstimate),
    infoUpdatedAt: v.infoUpdatedAt?.toISOString() ?? null,
  };
}

/** The AI suggestion shown next to the confirmed level: level and at most 3 reasons. */
function levelEstimateOf(json: Prisma.JsonValue | null): EditorVideoDto['levelEstimate'] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const { level, reasons } = json as { level?: unknown; reasons?: unknown };
  if (typeof level !== 'string' || !CEFR.includes(level as Cefr)) return null;
  const list = Array.isArray(reasons) ? reasons.filter((r): r is string => typeof r === 'string') : [];
  return { level: level as Cefr, reasons: list.slice(0, 3).map((r) => r.slice(0, 200)) };
}

function toSummary(json: Prisma.JsonValue): DiffSummary {
  const o = (json && typeof json === 'object' && !Array.isArray(json) ? json : {}) as Record<string, unknown>;
  return Object.fromEntries(SUMMARY_KEYS.map((k) => [k, typeof o[k] === 'number' ? o[k] : 0])) as unknown as DiffSummary;
}
