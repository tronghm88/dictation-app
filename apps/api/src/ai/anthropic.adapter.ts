import Anthropic from '@anthropic-ai/sdk';
import { AiProviderError, callProvider, parseAnswer, sdkTimeoutMs, type AdapterOptions } from './adapter-support';
import type { AiJsonRequest, AiJsonResult, AiStructuredProvider } from './provider';

/** Claude through the Messages API with `output_config.format` (FR-068, research R16). */
export class AnthropicAdapter implements AiStructuredProvider {
  readonly name = 'anthropic' as const;
  private readonly client: Anthropic;
  readonly model: string;

  constructor(private readonly options: AdapterOptions) {
    this.model = options.model;
    this.client = new Anthropic({
      apiKey: options.apiKey,
      // fixed, so ANTHROPIC_BASE_URL or ANTHROPIC_LOG cannot redirect the key or log requests
      baseURL: 'https://api.anthropic.com',
      logLevel: 'off',
      maxRetries: 0, // the report queue retries (FR-069)
      fetch: options.fetch,
    });
  }

  async generateJson(req: AiJsonRequest): Promise<AiJsonResult> {
    // No `thinking` or `effort`: the model is free text, and not every model accepts them.
    const message = await callProvider(
      this.name,
      req.timeoutMs,
      (signal) =>
        this.client.messages.create(
          {
            model: this.options.model,
            max_tokens: req.maxOutputTokens,
            system: req.system,
            messages: [{ role: 'user', content: req.prompt }],
            output_config: { format: { type: 'json_schema', schema: { ...req.jsonSchema } } },
          },
          { timeout: sdkTimeoutMs(req.timeoutMs), signal },
        ),
      (err) => (err instanceof Anthropic.APIError ? err.type : undefined),
    );
    const usage = {
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
    switch (message.stop_reason) {
      case 'end_turn':
        break;
      case 'refusal':
        throw new AiProviderError(this.name, 'the model refused to answer', usage);
      case 'max_tokens':
      case 'model_context_window_exceeded':
        throw new AiProviderError(this.name, 'the answer was cut off at the token limit', usage);
      default:
        throw new AiProviderError(this.name, 'the model stopped before the end of the answer', usage);
    }
    const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    return { data: parseAnswer(this.name, text, usage), ...usage };
  }
}
