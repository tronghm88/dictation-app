import type { AppConfig } from '../common/config/config';
import type { AiStructuredProvider } from './provider';

/**
 * The configured provider, or `null` when AI reports are off (FR-068, FR-069). Each adapter file
 * imports its own SDK, so with the dynamic imports only the configured SDK is loaded.
 */
export async function createAiProvider(ai: AppConfig['ai'], fetchFn?: typeof fetch): Promise<AiStructuredProvider | null> {
  if (!ai.enabled) return null;
  const { provider, model, apiKey } = ai;
  // loadConfig already refuses this; the check keeps the types honest
  if (!provider || !model || !apiKey) throw new Error('AI reports are on but provider, model or key is missing');
  const options = { apiKey, model, fetch: fetchFn };
  switch (provider) {
    case 'anthropic':
      return new (await import('./anthropic.adapter')).AnthropicAdapter(options);
    case 'openai':
      return new (await import('./openai.adapter')).OpenAiAdapter(options);
    case 'gemini':
      return new (await import('./gemini.adapter')).GeminiAdapter(options);
  }
}
