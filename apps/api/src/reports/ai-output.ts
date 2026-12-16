import { AI_PAIR_CODES, AI_VIDEO_TYPES, type AiInsight } from './report-types';

const PAIR_CODES: readonly unknown[] = AI_PAIR_CODES;
const VIDEO_TYPES: readonly unknown[] = AI_VIDEO_TYPES;
const VIDEO_TYPE_CODE = 'SUGGEST_VIDEO_TYPE';

/**
 * JSON Schema of the answer: AI codes, refs that were sent and enum values; no text and no free
 * number (FR-066b). Only keywords that Anthropic, OpenAI (strict) and Gemini all accept, so there
 * is no `minItems`, `uniqueItems` or `const`; `validateAiAnswer` is the real check.
 */
export function buildAnswerSchema(refs: readonly number[]): object {
  const item = (code: readonly string[], field: string, schema: object): object => ({
    type: 'object',
    additionalProperties: false,
    required: ['code', field],
    properties: { code: { type: 'string', enum: [...code] }, [field]: schema },
  });
  const items = [item([VIDEO_TYPE_CODE], 'value', { type: 'string', enum: [...AI_VIDEO_TYPES] })];
  // without a pair the pair codes are not offered (an empty enum is not valid)
  if (refs.length > 0) {
    items.unshift(item(AI_PAIR_CODES, 'pairRefs', { type: 'array', items: { type: 'integer', enum: [...refs] } }));
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['insights'],
    properties: { insights: { type: 'array', items: { anyOf: items } } },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPairCode = (code: unknown): code is (typeof AI_PAIR_CODES)[number] => PAIR_CODES.includes(code);
const isVideoType = (value: unknown): value is (typeof AI_VIDEO_TYPES)[number] => VIDEO_TYPES.includes(value);

/**
 * Checks the answer against the catalogue and the refs that were sent (FR-066b). Invalid items
 * are dropped. The result is built from known values only, so text or numbers written by the AI
 * cannot pass. There is one insight per code: refs of a repeated code are joined, and the first
 * video type wins. Throws when the answer as a whole has another shape, so the step tries again.
 */
export function validateAiAnswer(answer: unknown, sentRefs: readonly number[]): AiInsight[] {
  if (!isRecord(answer) || !Array.isArray(answer.insights)) throw new Error('The AI answer does not match the schema');

  const insights: AiInsight[] = [];
  for (const item of answer.insights as unknown[]) {
    if (!isRecord(item)) continue;
    const { code, pairRefs, value } = item;
    if (isPairCode(code) && Array.isArray(pairRefs)) {
      const earlier = insights.find((insight) => insight.code === code);
      const known = earlier && 'pairRefs' in earlier ? earlier.pairRefs : [];
      const refs = new Set([...known, ...sentRefs.filter((ref) => (pairRefs as unknown[]).includes(ref))]);
      if (earlier && 'pairRefs' in earlier) earlier.pairRefs = [...refs];
      else if (refs.size > 0) insights.push({ code, pairRefs: [...refs] });
    } else if (code === VIDEO_TYPE_CODE && isVideoType(value) && !insights.some((i) => i.code === VIDEO_TYPE_CODE)) {
      insights.push({ code: VIDEO_TYPE_CODE, value });
    }
  }
  return insights;
}
