/**
 * Request bodies of the practice routes (contracts/public-api.openapi.yaml), as JSON Schema
 * 2020-12 for `validateBody`. Stricter than the contract in two ways, so that no typed text can
 * be stored (clarification Q3): no unknown properties anywhere, and `hintsUsed` items have a
 * fixed shape. Array sizes are limited to keep a save small.
 */
const uuid = { type: 'string', format: 'uuid' } as const;
const count = { type: 'integer', minimum: 0, maximum: 1_000_000 } as const;
/**
 * `ClientTimelineVersion` (spec 005 FR-032): the lesson version the client loaded. Optional: an
 * old client that does not send it is accepted.
 */
const timelineVersion = { type: 'integer', minimum: 0, maximum: 2_000_000_000 } as const;

const TIME_RANGE = {
  type: 'object',
  required: ['fromS', 'toS'],
  additionalProperties: false,
  properties: { fromS: { type: 'number', minimum: 0 }, toS: { type: 'number', minimum: 0 } },
} as const;

const HINT_USE = {
  type: 'object',
  additionalProperties: false,
  properties: {
    level: { type: 'integer', minimum: 0, maximum: 4 },
    wordIdx: { type: 'integer', minimum: 0 },
    at: { type: 'string', format: 'date-time' },
  },
} as const;

export const PROGRESS_UPDATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    replaysFull: count,
    replaysPartial: count,
    partialRanges: { type: 'array', maxItems: 500, items: TIME_RANGE },
    submits: count,
    hintLevel: { type: 'integer', minimum: 0, maximum: 4 },
    revealedWordIdx: { type: 'array', maxItems: 500, items: { type: 'integer', minimum: 0, maximum: 10_000 } },
    hintsUsed: { type: 'array', maxItems: 500, items: HINT_USE },
    timeSpentMs: { type: 'integer', minimum: 0, maximum: 2_000_000_000 },
  },
} as const;

/** Body of `PATCH /attempts/{id}` (`AttemptProgressPatch`): the progress fields and the optional version. */
export const PROGRESS_PATCH_SCHEMA = {
  ...PROGRESS_UPDATE_SCHEMA,
  properties: { ...PROGRESS_UPDATE_SCHEMA.properties, timelineVersion },
} as const;

export const FINISH_SCHEMA = {
  type: 'object',
  required: ['outcome'],
  additionalProperties: false,
  properties: {
    timelineVersion,
    outcome: { type: 'string', enum: ['completed', 'skipped', 'revealed'] },
    firstSubmitText: { type: ['string', 'null'], maxLength: 1000 },
    finalProgress: PROGRESS_UPDATE_SCHEMA,
  },
} as const;

export const START_SESSION_SCHEMA = {
  type: 'object',
  required: ['videoId'],
  additionalProperties: false,
  properties: { videoId: uuid },
} as const;

export const START_ATTEMPT_SCHEMA = {
  type: 'object',
  required: ['sessionId', 'segmentId'],
  additionalProperties: false,
  properties: { sessionId: uuid, segmentId: uuid, timelineVersion },
} as const;

export const PROGRESS_SCHEMA = {
  type: 'object',
  required: ['currentSegmentIdx'],
  additionalProperties: false,
  properties: { currentSegmentIdx: { type: 'integer', minimum: 0, maximum: 100_000 }, timelineVersion },
} as const;
