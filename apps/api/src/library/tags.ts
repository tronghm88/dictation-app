/**
 * Tags of library lessons (spec 004 FR-034, research R13, data-model §9). Tags are free text,
 * compared without letter case and extra spaces: "Job Interview" and " job  interview " are the
 * same tag. The api stores the normalised form only.
 */
import { ProblemException } from '../common/http/problem';

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

// eslint-disable-next-line no-control-regex -- the point is to find control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Trim, collapse inner white space to one space, lower case. May return an empty string. */
export function normaliseTag(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Normalises a list of tags and removes duplicates (first one wins). Every tag must be 1–40
 * characters after normalising, without control characters, and at most 10 different tags →
 * else `422 invalid_tags`.
 */
export function normaliseTags(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const tag = normaliseTag(r);
    if (tag.length === 0 || [...tag].length > MAX_TAG_LENGTH || CONTROL.test(tag)) {
      throw invalidTags(`Each tag must be 1 to ${MAX_TAG_LENGTH} characters long.`);
    }
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > MAX_TAGS) throw invalidTags(`A lesson can have at most ${MAX_TAGS} tags.`);
  return out;
}

function invalidTags(detail: string): ProblemException {
  return new ProblemException(422, { code: 'invalid_tags', detail });
}
