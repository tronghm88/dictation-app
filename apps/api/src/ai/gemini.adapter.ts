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
  readonly model: string;

  constructor(private readonly options: AdapterOptions) {
    this.model = options.model;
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
    const counted = response.usageMetadata;
    const usage = {
      model: response.modelVersion ?? this.options.model,
      inputTokens: counted?.promptTokenCount,
      outputTokens:
        counted?.candidatesTokenCount === undefined
          ? undefined
          : counted.candidatesTokenCount + (counted.thoughtsTokenCount ?? 0),
    };
    const candidate = response.candidates?.[0];
    switch (candidate?.finishReason) {
      case FinishReason.STOP:
        break;
      case FinishReason.MAX_TOKENS:
        throw new AiProviderError(this.name, 'the answer was cut off at the token limit', usage);
      case undefined:
        if (!response.promptFeedback?.blockReason) {
          throw new AiProviderError(this.name, 'the model stopped before the end of the answer', usage);
        }
        throw new AiProviderError(this.name, 'the model refused to answer', usage);
      case FinishReason.SAFETY:
      case FinishReason.RECITATION:
      case FinishReason.BLOCKLIST:
      case FinishReason.PROHIBITED_CONTENT:
      case FinishReason.SPII:
      case FinishReason.MODEL_ARMOR:
        throw new AiProviderError(this.name, 'the model refused to answer', usage);
      default:
        throw new AiProviderError(this.name, 'the model stopped before the end of the answer', usage);
    }
    // not `response.text`: that getter prints warnings when there are thinking parts
    const parts = candidate?.content?.parts ?? [];
    const text = parts.map((part) => (part.thought ? '' : (part.text ?? ''))).join('');
    return { data: parseAnswer(this.name, text, usage), ...usage };
  }
}
