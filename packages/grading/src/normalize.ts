// Text normalisation before comparing answers (F-11, FR-026, research R10).
// Pure: no I/O. The word list is a bundled JSON file (see data/SOURCES.md).
// Contractions are kept as one token (owner decision 2026-12-10): "I'm" ≠ "I am".
import ukUsData from '../data/uk-us.json';

/** Largest whole number written as words; larger numbers stay as digits. */
export const MAX_NUMBER_AS_WORDS = 999_999;

// Maps (not plain objects) so that words like "constructor" never hit Object.prototype.
const UK_TO_US: ReadonlyMap<string, string> = new Map(Object.entries(ukUsData as Record<string, string>));

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
] as const; // prettier-ignore
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const;
const IRREGULAR_ORDINALS: ReadonlyMap<string, string> = new Map([
  ['one', 'first'],
  ['two', 'second'],
  ['three', 'third'],
  ['five', 'fifth'],
  ['eight', 'eighth'],
  ['nine', 'ninth'],
  ['twelve', 'twelfth'],
]);

function below100(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const unit = n % 10;
  const tens = TENS[Math.floor(n / 10)] ?? '';
  return unit === 0 ? tens : `${tens} ${ONES[unit] ?? ''}`;
}

function below1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) return below100(rest);
  const head = `${ONES[hundreds] ?? ''} hundred`;
  return rest === 0 ? head : `${head} ${below100(rest)}`;
}

/** 0..999 999 in US style without "and": 105 → "one hundred five". */
function cardinalWords(n: number): string {
  if (n < 1000) return below1000(n);
  const thousands = Math.floor(n / 1000);
  const rest = n % 1000;
  const head = `${below1000(thousands)} thousand`;
  return rest === 0 ? head : `${head} ${below1000(rest)}`;
}

/** "twenty one" → "twenty first", "one hundred" → "one hundredth". */
function ordinalWords(cardinal: string): string {
  const words = cardinal.split(' ');
  const last = words.pop() ?? '';
  const irregular = IRREGULAR_ORDINALS.get(last);
  const ordinal = irregular ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return [...words, ordinal].join(' ');
}

/**
 * Whole number (optionally with "," thousands groups), optional simple decimal, optional ordinal
 * suffix. Not part of a longer word ("2pm", "mp3" stay as they are).
 */
const NUMBER_PATTERN = /(?<![\p{L}\p{N}])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(st|nd|rd|th)?(?![\p{L}\p{N}])/gu;

/** "25" after the point → "two five". */
const decimalWords = (decimals: string) => [...decimals].map((d) => ONES[Number(d)] ?? d).join(' ');

function numberToWords(intPart: string, decimals: string | undefined, ordinalSuffix: string | undefined): string {
  const digits = intPart.replace(/,/g, '');
  const value = Number(digits);
  if (value > MAX_NUMBER_AS_WORDS) {
    return decimals === undefined ? digits : `${digits} point ${decimalWords(decimals)}`;
  }
  const words = cardinalWords(value);
  if (decimals !== undefined) return `${words} point ${decimalWords(decimals)}`;
  return ordinalSuffix ? ordinalWords(words) : words;
}

/**
 * Splits text into comparable tokens: lower case, punctuation removed (in-word apostrophes kept,
 * curly ones made straight), numbers 0–999 999 and ordinals written as words, British spelling
 * mapped to American. Contractions stay one token: `"I’m twenty!"` and `"I'm 20"` both give
 * `["i'm", "twenty"]`, while `"I am 20"` gives `["i", "am", "twenty"]`.
 */
export function normalizeTokens(text: string): string[] {
  const prepared = text
    .toLowerCase()
    .replace(/[’‘ʼ]/g, "'")
    .replace(NUMBER_PATTERN, (_m, int: string, dec: string | undefined, ord: string | undefined) =>
      ` ${numberToWords(int, dec, ord)} `,
    );

  const tokens: string[] = [];
  for (const raw of prepared.split(/[^\p{L}\p{N}']+/u)) {
    const word = raw.replace(/^'+|'+$/g, '');
    if (!word) continue;
    tokens.push(UK_TO_US.get(word) ?? word);
  }
  return tokens;
}
