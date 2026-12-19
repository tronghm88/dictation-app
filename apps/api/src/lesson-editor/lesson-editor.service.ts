import { Inject, Injectable } from '@nestjs/common';
import type { Cefr, Prisma } from '@prisma/client';
import type { DiffSummary } from '@dictation/timeline';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { editableLessonWhere, editorSentences, lessonNotFound, saverLabels, UUID } from './editor-data';
import type {
  EditorActor,
  EditorLessonDto,
  EditorVideoDto,
  TimelineHistoryDto,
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
