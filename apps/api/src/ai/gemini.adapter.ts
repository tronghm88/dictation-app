import { ApiError, FinishReason, GoogleGenAI } from '@google/genai';
import { AiProviderError, callProvider, parseAnswer, type AdapterOptions } from './adapter-support';
import type { AiJsonRequest, AiJsonResult, AiStructuredProvider } from './provider';

/** The status word of a Gemini error; the SDK keeps the error body as JSON in the message. */
function statusWord(err: object): unknown {
  if (!(err instanceof ApiError)) return undefined;
  try {
    const body = JSON.parse(err.message) as { error?: { status?: unknown } };
    return body.error?.status;
  } catch {
    return undefined;
  }
}

/** Google Gemini with `responseJsonSchema` (FR-068, research R16). */
export class GeminiAdapter implements AiStructuredProvider {
  readonly name = 'gemini' as const;
  private readonly client: GoogleGenAI;

  constructor(private readonly options: AdapterOptions) {
    this.client = new GoogleGenAI({
      apiKey: options.apiKey,
      // fixed, so GOOGLE_GENAI_USE_VERTEXAI or GOOGLE_GEMINI_BASE_URL cannot redirect the key
      vertexai: false,
      httpOptions: {
        baseUrl: 'https://generativelanguage.googleapis.com/',
        retryOptions: { attempts: 1 }, // the report queue retries (FR-069)
        fetch: options.fetch,
      },
    });
  }

  async generateJson(req: AiJsonRequest): Promise<AiJsonResult> {
    const response = await callProvider(
      this.name,
      req.timeoutMs,
      (signal) =>
        this.client.models.generateContent({
          model: this.options.model,
          contents: req.prompt,
          config: {
            systemInstruction: req.system,
            maxOutputTokens: req.maxOutputTokens,
            responseMimeType: 'application/json',
            responseJsonSchema: req.jsonSchema,
            store: false, // no request log at the provider (Principle I)
            abortSignal: signal,
          },
        }),
      statusWord,
    );
    const candidate = response.candidates?.[0];
    switch (candidate?.finishReason) {
      case FinishReason.STOP:
        break;
      case FinishReason.MAX_TOKENS:
        throw new AiProviderError(this.name, 'the answer was cut off at the token limit');
      case undefined:
        if (!response.promptFeedback?.blockReason) {
          throw new AiProviderError(this.name, 'the model stopped before the end of the answer');
        }
        throw new AiProviderError(this.name, 'the model refused to answer');
      case FinishReason.SAFETY:
      case FinishReason.RECITATION:
      case FinishReason.BLOCKLIST:
      case FinishReason.PROHIBITED_CONTENT:
      case FinishReason.SPII:
      case FinishReason.MODEL_ARMOR:
        throw new AiProviderError(this.name, 'the model refused to answer');
      default:
        throw new AiProviderError(this.name, 'the model stopped before the end of the answer');
    }
    // not `response.text`: that getter prints warnings when there are thinking parts
    const parts = candidate?.content?.parts ?? [];
    const text = parts.map((part) => (part.thought ? '' : (part.text ?? ''))).join('');
    const usage = response.usageMetadata;
    return {
      data: parseAnswer(this.name, text),
      model: response.modelVersion ?? this.options.model,
      inputTokens: usage?.promptTokenCount,
      outputTokens:
        usage?.candidatesTokenCount === undefined
          ? undefined
          : usage.candidatesTokenCount + (usage.thoughtsTokenCount ?? 0),
    };
  }
}
