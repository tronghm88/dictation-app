import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import type { Cefr, Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';

/**
 * CEFR level estimate from the worker (spec 004 research R12, data-model §9). Principle II: the
 * api does not trust the worker's own check. An estimate is kept only when it matches the
 * `LevelEstimate` JSON Schema; a `hardWords` item that does not occur in the lesson text (case
 * ignored, whole words) is removed and the rest of the estimate is kept (FR-040). An estimate
 * that fails the schema is "no estimate": it is dropped and the lesson is stored as usual.
 */

export interface LevelMetricsIn {
  wpm: number;
  meanWords: number;
  unclearShare: number;
  words: number;
}

export interface LevelEstimateIn {
  level: Cefr;
  confidence: 'low' | 'medium' | 'high';
  reasons: string[];
  hardWords: string[];
  metrics: LevelMetricsIn;
  promptVersion: string;
  model: string;
}

/** `videos.level_estimate`: the checked estimate and when the api stored it. */
export interface StoredLevelEstimate extends LevelEstimateIn {
  createdAt: string;
}

/** `levelEstimate` of a `transcribe` / `transcribe_audio` payload (ingest `LevelEstimateSettings`). */
export interface LevelEstimateSettings {
  enabled: boolean;
  runs: number;
  maxWords: number;
}

const LEVEL_ESTIMATE_SCHEMA = { $defs: ingestSchemaJson.$defs, $ref: '#/$defs/LevelEstimate' };

/** The job payload settings, from configuration (research R15: the operator changes one place). */
export function levelEstimateSettings(config: Pick<AppConfig, 'levelEstimate'>): LevelEstimateSettings {
  const { enabled, runs, maxWords } = config.levelEstimate;
  return { enabled, runs, maxWords };
}

/**
 * Splits `levelEstimate` off a worker body, so the rest can be validated on its own and an
 * invalid estimate never rejects the lesson. Non-object bodies are returned unchanged.
 */
export function splitLevelEstimate(body: unknown): { rest: unknown; levelEstimate: unknown } {
  if (body === null || typeof body !== 'object' || Array.isArray(body) || !('levelEstimate' in body)) {
    return { rest: body, levelEstimate: undefined };
  }
  const { levelEstimate, ...rest } = body as Record<string, unknown>;
  return { rest, levelEstimate };
}

/**
 * The estimate when it is valid for a lesson with these sentence texts, else null. `undefined`
 * (no estimate sent) is null too.
 */
export function checkLevelEstimate(raw: unknown, sentences: readonly string[]): LevelEstimateIn | null {
  if (raw === undefined || raw === null) return null;
  let estimate: LevelEstimateIn;
  try {
    estimate = validateBody<LevelEstimateIn>(LEVEL_ESTIMATE_SCHEMA, raw, 422);
  } catch (err) {
    if (err instanceof ProblemException) return null;
    throw err;
  }
  const text = sentences.join(' ');
  return { ...estimate, hardWords: estimate.hardWords.filter((w) => occursIn(w, text)) };
}

/**
 * True when `phrase` occurs in `text` as whole words, case ignored, any whitespace between its
 * words ("call into question" occurs in "They call into question…", not in "recall into
 * questions"). Same rule as the worker's `level.py` (`(?<![\w'])…(?![\w'])`; Python's `\w` is
 * letters, digits and underscore), so the api never drops an estimate the worker accepted.
 */
export function occursIn(phrase: string, text: string): boolean {
  const parts = phrase.split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return false;
  const body = parts.map(escapeRegExp).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_'])${body}(?![\\p{L}\\p{N}\\p{M}_'])`, 'iu').test(text);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Stores a checked estimate inside the caller's transaction: the latest full estimate in
 * `videos.level_estimate` and one history row in `level_estimates` (FR-041, SC-011/SC-012).
 * `videoId` must belong to `userId` (Principle III); returns false and writes nothing otherwise.
 */
export async function storeLevelEstimate(
  tx: Prisma.TransactionClient,
  userId: string,
  videoId: string,
  estimate: LevelEstimateIn,
  now: Date = new Date(),
): Promise<boolean> {
  const stored: StoredLevelEstimate = { ...estimate, createdAt: now.toISOString() };
  const updated = await userScoped(tx.video, userId).updateMany({
    where: { id: videoId },
    data: { levelEstimate: stored as unknown as Prisma.InputJsonObject },
  });
  if (updated.count !== 1) return false;
  await tx.levelEstimate.create({
    data: {
      id: uuidv7(),
      videoId,
      level: estimate.level,
      confidence: estimate.confidence,
      promptVersion: estimate.promptVersion,
      model: estimate.model,
      createdAt: now,
    },
  });
  return true;
}

/**
 * One stored sentence for the metrics: its word range in `words`, its own word count when the
 * lesson editor wrote it (`segments.words`, spec 005 research R4) and low-confidence words.
 */
export interface MetricsSentence {
  wordFrom: number;
  wordTo: number;
  wordCount?: number;
  lowConfidenceWordIdx: readonly number[];
}

/** One stored word timing (`video_words.data`), in lesson order. */
export interface MetricsWord {
  start: number;
  end: number;
}

/**
 * Measured numbers sent with an `estimate_level` job (research R12, Principle II: code
 * computes). The same formulas as the worker's `pipeline/level_metrics.py`, so a re-estimate
 * gets the numbers the first estimate got:
 * - `words`: number of words of the lesson;
 * - `wpm`: `words` / (end of the last word − start of the first word) × 60; 0 when that time is
 *   0 (pauses between sentences count as speaking time);
 * - `meanWords`: Σ words per sentence / number of sentences (`wordCount` of an editor-written
 *   sentence, else `wordTo` − `wordFrom` + 1); 0 without sentences;
 * - `unclearShare`: share of sentences with a non-empty `lowConfidenceWordIdx`; 0 without sentences.
 * Rounding as Python's `round`: `wpm` and `meanWords` to 1 decimal, `unclearShare` to 3.
 */
export function computeLevelMetrics(sentences: readonly MetricsSentence[], words: readonly MetricsWord[]): LevelMetricsIn {
  let wpm = 0;
  if (words.length > 0) {
    const span = words[words.length - 1]!.end - words[0]!.start;
    wpm = span > 0 ? roundHalfEven((words.length / span) * 60, 1) : 0;
  }
  const n = sentences.length;
  const sentenceWords = sentences.reduce((sum, s) => sum + (s.wordCount ?? Math.max(0, s.wordTo - s.wordFrom + 1)), 0);
  return {
    wpm,
    meanWords: n > 0 ? roundHalfEven(sentenceWords / n, 1) : 0,
    unclearShare: n > 0 ? roundHalfEven(sentences.filter((s) => s.lowConfidenceWordIdx.length > 0).length / n, 3) : 0,
    words: words.length,
  };
}

/** Like Python's `round(x, digits)` for these numbers: exact halves go to the even neighbour (1/8 → 0.12). */
export function roundHalfEven(x: number, digits: number): number {
  const f = 10 ** digits;
  const scaled = x * f;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  const whole = diff > 0.5 ? floor + 1 : diff < 0.5 ? floor : floor % 2 === 0 ? floor : floor + 1;
  return whole / f;
}

/** The `LevelEstimate` of the public `Video` (learner, own lessons only): no audit fields. */
export interface LevelEstimateSummary {
  level: Cefr;
  confidence: 'low' | 'medium' | 'high';
  reasons: string[];
  hardWords: string[];
}

const LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
const CONFIDENCES = new Set(['low', 'medium', 'high']);

/** The learner view of a stored estimate; null when nothing (or something unreadable) is stored. */
export function levelEstimateSummary(stored: Prisma.JsonValue | null): LevelEstimateSummary | null {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const { level, confidence, reasons, hardWords } = stored as Record<string, unknown>;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (typeof level !== 'string' || !LEVELS.has(level)) return null;
  if (typeof confidence !== 'string' || !CONFIDENCES.has(confidence)) return null;
  if (!strings(reasons) || !strings(hardWords)) return null;
  return {
    level: level as Cefr,
    confidence: confidence as LevelEstimateSummary['confidence'],
    reasons: [...reasons],
    hardWords: [...hardWords],
  };
}
