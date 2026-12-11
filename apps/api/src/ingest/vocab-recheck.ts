import { normalizeTokens } from '@dictation/grading';
import type { TranscribeResultIn, VocabItemIn } from './ingest-payloads';

/**
 * Vocabulary re-check of a worker result (F-22, FR-051, Principle II: the api does not trust the
 * worker's own check). `wordFrom`/`wordTo` of an item are inclusive positions of the
 * whitespace-separated words of its segment's `text` (contracts/ingest-api.md).
 */

/** The whitespace-separated words of a sentence. */
export function sentenceWords(text: string): string[] {
  return text.split(/\s+/u).filter(Boolean);
}

/**
 * True when the range lies inside the sentence and the item's normalised tokens appear in order
 * in the range's tokens, with the range starting at the item's first token and ending at its
 * last one ("picked up" matches the words "picked it up", not "picked it" or "She picked it up").
 */
export function vocabMatchesWords(words: readonly string[], wordFrom: number, wordTo: number, text: string): boolean {
  if (!Number.isInteger(wordFrom) || !Number.isInteger(wordTo)) return false;
  if (wordFrom < 0 || wordTo < wordFrom || wordTo >= words.length) return false;
  const item = normalizeTokens(text);
  const span = normalizeTokens(words.slice(wordFrom, wordTo + 1).join(' '));
  if (item.length === 0 || span.length === 0) return false;
  if (span[0] !== item[0] || span[span.length - 1] !== item[item.length - 1]) return false;
  let k = 0;
  for (const token of span) {
    if (k < item.length && token === item[k]) k++;
  }
  return k === item.length;
}

/** The items that can be stored: their segment exists and they match its words. Others are dropped. */
export function recheckVocabItems(r: TranscribeResultIn): VocabItemIn[] {
  const words = new Map(r.segments.map((s) => [s.idx, sentenceWords(s.text)]));
  return r.vocabItems.filter((v) => {
    const segmentWords = words.get(v.segmentIdx);
    return segmentWords !== undefined && vocabMatchesWords(segmentWords, v.wordFrom, v.wordTo, v.text);
  });
}
