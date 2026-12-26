import type { AiProvider } from '../common/config/config';

/** Injection token for the configured `AiStructuredProvider`, or `null` when AI reports are off. */
export const AI_STRUCTURED_PROVIDER = Symbol('AI_STRUCTURED_PROVIDER');

export interface AiJsonRequest {
  system: string;
  prompt: string;
  jsonSchema: object;
  maxOutputTokens: number;
  timeoutMs: number;
}

export interface AiJsonResult {
  /** Parsed JSON; the caller validates it and never trusts the adapter. */
  data: unknown;
  /** Model id reported by the provider. */
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

/** One JSON-in, JSON-out call to a cloud AI provider (research R16, FR-068). */
export interface AiStructuredProvider {
  readonly name: AiProvider;
  /** The configured model name; its price is looked up first (spec 013 research R5). */
  readonly model: string;
  generateJson(req: AiJsonRequest): Promise<AiJsonResult>;
}
