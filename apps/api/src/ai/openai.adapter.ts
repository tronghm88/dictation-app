import OpenAI from 'openai';
import { AiProviderError, callProvider, parseAnswer, sdkTimeoutMs, type AdapterOptions } from './adapter-support';
import type { AiJsonRequest, AiJsonResult, AiStructuredProvider } from './provider';

/** OpenAI through the Responses API with a strict JSON Schema format (FR-068, research R16). */
export class OpenAiAdapter implements AiStructuredProvider {
  readonly name = 'openai' as const;
  private readonly client: OpenAI;
  readonly model: string;

  constructor(private readonly options: AdapterOptions) {
    this.model = options.model;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      // fixed, so OPENAI_BASE_URL or OPENAI_LOG cannot redirect the key or log requests
      baseURL: 'https://api.openai.com/v1',
      logLevel: 'off',
      // only the configured key decides the account, not OPENAI_ORG_ID or OPENAI_PROJECT_ID
      organization: null,
      project: null,
      maxRetries: 0, // the report queue retries (FR-069)
      fetch: options.fetch,
    });
  }

  async generateJson(req: AiJsonRequest): Promise<AiJsonResult> {
    const response = await callProvider(
      this.name,
      req.timeoutMs,
      (signal) =>
        this.client.responses.create(
          {
            model: this.options.model,
            instructions: req.system,
            input: req.prompt,
            max_output_tokens: req.maxOutputTokens,
            store: false, // the default keeps the request at the provider (Principle I)
            text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: { ...req.jsonSchema } } },
          },
          { timeout: sdkTimeoutMs(req.timeoutMs), signal },
        ),
      (err) => (err instanceof OpenAI.APIError ? err.code : undefined),
    );
    const usage = {
      model: response.model,
      inputTokens: response.usage?.input_tokens,
      outputTokens: response.usage?.output_tokens,
    };
    const parts = response.output.flatMap((item) => (item.type === 'message' ? item.content : []));
    const reason = response.incomplete_details?.reason;
    if (reason === 'content_filter' || parts.some((part) => part.type === 'refusal')) {
      throw new AiProviderError(this.name, 'the model refused to answer', usage);
    }
    if (reason === 'max_output_tokens') {
      throw new AiProviderError(this.name, 'the answer was cut off at the token limit', usage);
    }
    if (response.status !== 'completed') {
      throw new AiProviderError(this.name, 'the model stopped before the end of the answer', usage);
    }
    const text = parts.map((part) => (part.type === 'output_text' ? part.text : '')).join('');
    return { data: parseAnswer(this.name, text, usage), ...usage };
  }
}
