import type { AiJsonRequest } from '../ai/provider';
import { buildAnswerSchema } from './ai-output';
import { buildAiPayload, hasPracticeData, refsOf } from './ai-payload';
import { REPORT_V1_PROMPT } from './prompts/report-v1';
import type { ReportInput } from './report-types';

/**
 * The full request for one report, with the refs the answer may use. null when there is nothing
 * to judge: no pair that may be sent, and no practice to base a video type on.
 */
export function buildAiRequest(
  input: ReportInput,
  limits: Pick<AiJsonRequest, 'maxOutputTokens' | 'timeoutMs'>,
): { request: AiJsonRequest; refs: number[] } | null {
  const payload = buildAiPayload(input);
  const refs = refsOf(payload);
  if (refs.length === 0 && !hasPracticeData(payload)) return null;
  return {
    refs,
    request: {
      system: REPORT_V1_PROMPT,
      prompt: JSON.stringify(payload),
      jsonSchema: buildAnswerSchema(refs),
      maxOutputTokens: limits.maxOutputTokens,
      timeoutMs: limits.timeoutMs,
    },
  };
}
