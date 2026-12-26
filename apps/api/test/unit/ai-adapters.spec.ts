import { AiProviderError } from '../../src/ai/adapter-support';
import { createAiProvider } from '../../src/ai/provider-factory';
import type { AiJsonRequest, AiStructuredProvider } from '../../src/ai/provider';
import type { AiProvider } from '../../src/common/config/config';

// T113 (US6, FR-068): each adapter against fake HTTP responses. No test reaches a real api: the
// SDKs get a fake `fetch`.
const KEY = 'sk-test-SECRET-0123456789';
const MODEL = 'some-model-1';
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok'],
  properties: { ok: { type: 'boolean' } },
};
const REQ: AiJsonRequest = {
  system: 'SYSTEM-TEXT',
  prompt: 'PROMPT-TEXT',
  jsonSchema: SCHEMA,
  maxOutputTokens: 1234,
  timeoutMs: 5000,
};

interface Sent {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}
type Responder = (init: RequestInit | undefined) => Response | Promise<Response>;

function fakeFetch(respond: Responder): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return respond(init);
  };
  return { fetch: fn as typeof fetch, sent };
}
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface ProviderCase {
  name: AiProvider;
  url: string;
  keyHeader: [string, string];
  /** The request body the adapter must send. */
  body: Record<string, unknown>;
  answer(text: string): unknown;
  refusals: unknown[];
  cutOff: unknown;
  errorBody: unknown;
  errorCode: string;
}

const anthropic = (text: string, stopReason = 'end_turn'): unknown => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'model-reported',
  content: [
    { type: 'thinking', thinking: '', signature: 's' },
    { type: 'text', text, citations: null },
  ],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 11, output_tokens: 7 },
});
const openai = (content: unknown[], extra: object = {}): unknown => ({
  id: 'resp_1',
  object: 'response',
  status: 'completed',
  model: 'model-reported',
  error: null,
  incomplete_details: null,
  output: [
    { type: 'reasoning', id: 'rs_1', summary: [] },
    { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content },
  ],
  usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18 },
  ...extra,
});
const outputText = (text: string): unknown => ({ type: 'output_text', text, annotations: [] });
const gemini = (text: string, finishReason = 'STOP'): unknown => ({
  candidates: [
    {
      content: { role: 'model', parts: [{ text: 'a thought', thought: true }, { text }] },
      finishReason,
      index: 0,
    },
  ],
  usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5, thoughtsTokenCount: 2 },
  modelVersion: 'model-reported',
});
const ECHO = `bad key ${KEY} in request PROMPT-TEXT`;

const CASES: ProviderCase[] = [
  {
    name: 'anthropic',
    url: 'https://api.anthropic.com/v1/messages',
    keyHeader: ['authorization', `Bearer ${KEY}`], // SDK 1.x sends the key as a bearer token
    body: {
      model: MODEL,
      max_tokens: 1234,
      system: 'SYSTEM-TEXT',
      messages: [{ role: 'user', content: 'PROMPT-TEXT' }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    },
    answer: (text) => anthropic(text),
    refusals: [anthropic('{"ok":true}', 'refusal')],
    cutOff: anthropic('{"ok":true}', 'max_tokens'),
    errorBody: { type: 'error', error: { type: 'rate_limit_error', message: ECHO } },
    errorCode: 'rate_limit_error',
  },
  {
    name: 'openai',
    url: 'https://api.openai.com/v1/responses',
    keyHeader: ['authorization', `Bearer ${KEY}`],
    body: {
      model: MODEL,
      max_output_tokens: 1234,
      instructions: 'SYSTEM-TEXT',
      input: 'PROMPT-TEXT',
      store: false,
      text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: SCHEMA } },
    },
    answer: (text) => openai([outputText(text)]),
    refusals: [
      openai([{ type: 'refusal', refusal: 'I cannot' }]),
      openai([outputText('{"ok":true}')], { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }),
    ],
    cutOff: openai([outputText('{"ok":true}')], {
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
    }),
    errorBody: { error: { code: 'rate_limit_exceeded', type: 'requests', message: ECHO } },
    errorCode: 'rate_limit_exceeded',
  },
  {
    name: 'gemini',
    url: `https://generativelanguage.googleapis.com/v1/models/${MODEL}:generateContent`,
    keyHeader: ['x-goog-api-key', KEY],
    body: {
      contents: [{ role: 'user', parts: [{ text: 'PROMPT-TEXT' }] }],
      systemInstruction: { role: 'user', parts: [{ text: 'SYSTEM-TEXT' }] },
      generationConfig: {
        maxOutputTokens: 1234,
        responseMimeType: 'application/json',
        responseJsonSchema: SCHEMA,
      },
      store: false,
    },
    answer: (text) => gemini(text),
    refusals: [gemini('{"ok":true}', 'SAFETY'), { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }],
    cutOff: gemini('{"ok":true}', 'MAX_TOKENS'),
    errorBody: { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: ECHO } },
    errorCode: 'RESOURCE_EXHAUSTED',
  },
];

async function provider(name: AiProvider, fetchFn: typeof fetch): Promise<AiStructuredProvider> {
  const made = await createAiProvider(
    { enabled: true, provider: name, model: MODEL, apiKey: KEY, timeoutMs: 5000, maxOutputTokens: 1234 },
    fetchFn,
  );
  if (!made) throw new Error('no provider');
  return made;
}

/** The error of a failing call; nothing in it may hold the key, a header or the request body. */
async function failure(p: AiStructuredProvider, req: AiJsonRequest = REQ): Promise<Error> {
  const err: unknown = await p.generateJson(req).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(err instanceof Error)) throw new Error('expected the call to fail');
  const everything = [err.message, err.stack, JSON.stringify(err, Object.getOwnPropertyNames(err)), String(err.cause)];
  for (const text of everything) {
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('PROMPT-TEXT');
    expect(text).not.toContain('SYSTEM-TEXT');
    expect(text).not.toMatch(/x-api-key|authorization|x-goog-api-key/i);
  }
  return err;
}

describe.each(CASES)('$name adapter (T113)', (c) => {
  it('sends the model, prompt, limit and JSON Schema in the native structured output form', async () => {
    const http = fakeFetch(() => json(c.answer('{"ok":true}')));
    await (await provider(c.name, http.fetch)).generateJson(REQ);
    expect(http.sent).toHaveLength(1);
    expect(http.sent[0]?.url).toBe(c.url);
    expect(http.sent[0]?.headers.get(c.keyHeader[0])).toBe(c.keyHeader[1]);
    expect(http.sent[0]?.body).toEqual(c.body);
  });

  it('returns the parsed JSON, the model the provider reports and the token counts', async () => {
    const http = fakeFetch(() => json(c.answer('{"ok":true}')));
    const p = await provider(c.name, http.fetch);
    expect(p.name).toBe(c.name);
    expect(await p.generateJson(REQ)).toEqual({
      data: { ok: true },
      model: 'model-reported',
      inputTokens: 11,
      outputTokens: 7,
    });
  });

  it('fails on a refusal, even when the answer holds JSON', async () => {
    for (const refusal of c.refusals) {
      const http = fakeFetch(() => json(refusal));
      expect((await failure(await provider(c.name, http.fetch))).message).toMatch(/refused/);
    }
  });

  it('fails on an answer cut off at the token limit', async () => {
    const http = fakeFetch(() => json(c.cutOff));
    expect((await failure(await provider(c.name, http.fetch))).message).toMatch(/cut off/);
  });

  it('fails on an answer that is not JSON, without quoting it', async () => {
    for (const text of ['not-json-at-all', '']) {
      const http = fakeFetch(() => json(c.answer(text)));
      const err = await failure(await provider(c.name, http.fetch));
      expect(err.message).toMatch(/not valid JSON/);
      expect(err.message).not.toContain('not-json');
    }
  });

  it('reports status and code of an HTTP error, tries once, and drops the text of the provider', async () => {
    for (const status of [429, 500]) {
      const http = fakeFetch(() => json(c.errorBody, status));
      const err = await failure(await provider(c.name, http.fetch));
      expect(err.message).toBe(`${c.name}: HTTP ${status} (${c.errorCode})`);
      expect(http.sent).toHaveLength(1);
    }
  });

  it('says which model it was configured for', async () => {
    const http = fakeFetch(() => json(c.answer('{"ok":true}')));
    expect((await provider(c.name, http.fetch)).model).toBe(MODEL);
  });

  it('keeps the token counts of an answer it cannot use, so the call is not counted as free', async () => {
    const usage = { model: 'model-reported', inputTokens: 11, outputTokens: 7 };
    for (const body of [c.refusals[0], c.cutOff, c.answer('not-json-at-all')]) {
      const http = fakeFetch(() => json(body));
      const err = await failure(await provider(c.name, http.fetch));
      expect((err as AiProviderError).usage).toEqual(usage);
    }
  });

  it('has no token counts when the provider did not answer', async () => {
    for (const respond of [() => json(c.errorBody, 500), () => Promise.reject(new TypeError('fetch failed'))]) {
      const err = await failure(await provider(c.name, fakeFetch(respond).fetch));
      expect((err as AiProviderError).usage).toBeUndefined();
    }
  });

  it('reports a broken connection without details', async () => {
    const http = fakeFetch(() => Promise.reject(new TypeError(`fetch failed ${ECHO}`)));
    expect((await failure(await provider(c.name, http.fetch))).message).toBe(`${c.name}: connection failed`);
    expect(http.sent).toHaveLength(1);
  });

  it('stops after timeoutMs when no answer comes, and aborts the request', async () => {
    let signal: AbortSignal | null | undefined;
    const http = fakeFetch(
      (init) =>
        new Promise<Response>((_, reject) => {
          signal = init?.signal;
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const err = await failure(await provider(c.name, http.fetch), { ...REQ, timeoutMs: 50 });
    expect(err.message).toBe(`${c.name}: no answer within 50 ms`);
    expect(signal?.aborted).toBe(true);
    expect(http.sent).toHaveLength(1);
  });

  it('stops after timeoutMs when the answer starts but never ends', async () => {
    const http = fakeFetch(
      () => new Response(new ReadableStream({}), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const err = await failure(await provider(c.name, http.fetch), { ...REQ, timeoutMs: 50 });
    expect(err.message).toBe(`${c.name}: no answer within 50 ms`);
  });
});

describe('provider factory (T118, FR-068)', () => {
  const PACKAGES: Record<AiProvider, string> = {
    anthropic: '@anthropic-ai/sdk',
    openai: 'openai',
    gemini: '@google/genai',
  };

  it('gives null when AI reports are off', async () => {
    expect(await createAiProvider({ enabled: false, timeoutMs: 1, maxOutputTokens: 1 })).toBeNull();
  });

  it.each(Object.keys(PACKAGES) as AiProvider[])('loads only the SDK of %s', async (name) => {
    const loaded: string[] = [];
    jest.resetModules();
    for (const pkg of Object.values(PACKAGES)) {
      jest.doMock(pkg, () => {
        loaded.push(pkg);
        return jest.requireActual<object>(pkg);
      });
    }
    try {
      const factory = await import('../../src/ai/provider-factory');
      expect(loaded).toEqual([]);
      await factory.createAiProvider({ enabled: true, provider: name, model: MODEL, apiKey: KEY, timeoutMs: 1, maxOutputTokens: 1 });
      expect(loaded).toEqual([PACKAGES[name]]);
    } finally {
      for (const pkg of Object.values(PACKAGES)) jest.dontMock(pkg);
      jest.resetModules();
    }
  });
});
