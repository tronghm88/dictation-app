import { type GradingConfig, defaultGradingConfig, mergeGradingConfig } from '@dictation/grading';
import type { ServerDefaults } from './config';

/**
 * Effective learner config (data-model.md §7, Principle VII): grading defaults from
 * `@dictation/grading` and player defaults from the server config, with the learner's
 * overrides from `users.settings` on top. Sent to the web in the lesson response and used by
 * the api to compute scores, so both sides use the same values.
 */
export interface LearnerConfig extends GradingConfig {
  player: ServerDefaults['player'];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min;
const isInt = (v: unknown, min = 0): v is number => isNum(v, min) && Number.isInteger(v);

/** Copies the listed keys of `src` that pass `ok`; anything else in the settings is ignored. */
function pick<K extends string>(src: unknown, keys: readonly K[], ok: (v: unknown) => boolean): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  if (!isObj(src)) return out;
  for (const k of keys) if (ok(src[k])) out[k] = src[k] as number;
  return out;
}

/**
 * `settings` is the raw `users.settings` JSON. Only known keys with valid values are used, so a
 * bad stored value falls back to the default instead of breaking grading.
 */
export function effectiveLearnerConfig(settings: unknown, defaults: Pick<ServerDefaults, 'player'>): LearnerConfig {
  const s = isObj(settings) ? settings : {};
  const hint = isObj(s.hint) ? s.hint : {};
  const replaysPerLevel = hint.replaysPerLevel;
  const validLadder =
    Array.isArray(replaysPerLevel) && replaysPerLevel.length === 4 && replaysPerLevel.every((n) => isInt(n, 1));

  const grading = mergeGradingConfig(
    {
      hint: validLadder ? { replaysPerLevel: [...replaysPerLevel] as GradingConfig['hint']['replaysPerLevel'] } : undefined,
      score: pick(s.score, ['replayPenalty', 'revealPenalty', 'min'], (v) => isNum(v)),
      nearMiss: pick(s.nearMiss, ['minWordLen', 'shortWordMaxLen', 'shortMaxDistance', 'longMaxDistance'], (v) => isInt(v)),
    },
    defaultGradingConfig,
  );
  return {
    ...grading,
    hint: { replaysPerLevel: [...grading.hint.replaysPerLevel] as GradingConfig['hint']['replaysPerLevel'] },
    player: { ...defaults.player, ...pick(s.player, ['padMs', 'minRangeS'], (v) => isNum(v)) },
  };
}
