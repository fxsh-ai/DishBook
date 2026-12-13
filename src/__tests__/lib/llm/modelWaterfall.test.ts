import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_31_FLASH_LITE,
  GEMINI_35_FLASH_LITE,
  GEMINI_36_FLASH,
  GEMINI_37_FLASH,
  GEMINI_38_FLASH,
  GEMINI_4_HYDROGEN,
  GROQ_GPT_OSS_MODEL,
  LITE_WATERFALL,
  ModelWaterfallError,
  OPENROUTER_FREE_MODEL,
  STRONG_GEMINI_MODELS,
  STRONG_WATERFALL,
  clearModelCooldowns,
  extractJsonText,
  getWaterfallEntries,
  isModelOverloaded,
  markModelOverloaded,
  runJsonWaterfall,
  type InlineImage,
  type LlmProvider,
  type WaterfallEnv,
} from '../../../lib/llm/modelWaterfall';

const originalFetch = globalThis.fetch;

const baseEnv: WaterfallEnv = {
  GEMINI_API_KEY: 'gemini-secret-key',
  GROQ_API_KEY: 'groq-secret-key',
  OPENROUTER_API_KEY: 'openrouter-secret-key',
  APP_ORIGIN: 'https://example.app',
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearModelCooldowns();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('modelWaterfall configuration', () => {
  it('places gemini-4-hydrogen at the top of the strong waterfall with lite and open-weight fallbacks', () => {
    expect(STRONG_GEMINI_MODELS).toEqual([
      GEMINI_4_HYDROGEN,
      GEMINI_38_FLASH,
      GEMINI_37_FLASH,
      GEMINI_36_FLASH,
    ]);
    expect(STRONG_WATERFALL.map((entry) => entry.model)).toEqual([
      GEMINI_4_HYDROGEN,
      GEMINI_38_FLASH,
      GEMINI_37_FLASH,
      GEMINI_36_FLASH,
      GEMINI_35_FLASH_LITE,
      GEMINI_31_FLASH_LITE,
      GROQ_GPT_OSS_MODEL,
      OPENROUTER_FREE_MODEL,
    ]);
  });

  it('keeps the lite waterfall strictly below strong models', () => {
    expect(LITE_WATERFALL.map((entry) => entry.model)).toEqual([
      GEMINI_35_FLASH_LITE,
      GEMINI_31_FLASH_LITE,
      GROQ_GPT_OSS_MODEL,
      OPENROUTER_FREE_MODEL,
    ]);
    expect(STRONG_GEMINI_MODELS.length).toBeGreaterThan(0);
    for (const strongModel of STRONG_GEMINI_MODELS) {
      expect(LITE_WATERFALL.some((entry) => entry.model === strongModel)).toBe(false);
    }
  });

  it('excludes text-only providers when multimodal is requested', () => {
    const entries = getWaterfallEntries('strong', { multimodal: true });
    const providers: LlmProvider[] = entries.map((entry) => entry.provider);
    expect(entries.every((entry) => entry.multimodal)).toBe(true);
    expect(providers.some((provider) => provider === 'groq' || provider === 'openrouter')).toBe(false);
  });

  it('skips cooled-down strong Gemini models until their cooldown expires', () => {
    vi.useFakeTimers();
    markModelOverloaded(GEMINI_4_HYDROGEN, 30_000);
    expect(isModelOverloaded(GEMINI_4_HYDROGEN)).toBe(true);
    expect(getWaterfallEntries('strong')[0]?.model).toBe(GEMINI_38_FLASH);

    vi.advanceTimersByTime(31_000);
    expect(isModelOverloaded(GEMINI_4_HYDROGEN)).toBe(false);
    expect(getWaterfallEntries('strong')[0]?.model).toBe(GEMINI_4_HYDROGEN);
  });
});

describe('extractJsonText', () => {
  it('strips think blocks, markdown fences, and surrounding chatter', () => {
    expect(JSON.parse(extractJsonText('<think>plan</think>\n```json\n{"a": 1}\n```'))).toEqual({ a: 1 });
    expect(JSON.parse(extractJsonText('Here is the JSON: {"ok": true} thanks!'))).toEqual({ ok: true });
    expect(JSON.parse(extractJsonText('Items: [1, 2, 3]'))).toEqual([1, 2, 3]);
  });

  it('extracts arrays of objects wrapped in prose taking the first valid object unless it sits inside an earlier array', () => {
    expect(JSON.parse(extractJsonText('Results: [{"a": 1}, {"b": 2}] done'))).toEqual([{ a: 1 }, { b: 2 }]);
    expect(JSON.parse(extractJsonText('Single: [{"a": 1}] end'))).toEqual([{ a: 1 }]);
    expect(JSON.parse(extractJsonText('Note {not json}: [1, 2]'))).toEqual([1, 2]);
    expect(JSON.parse(extractJsonText('Options [1, 2, 3] then {}'))).toEqual({});
    expect(JSON.parse(extractJsonText('Use {name} like this: {"a": "x}"}'))).toEqual({ a: 'x}' });
  });

  it('throws ModelWaterfallError when no valid JSON exists', () => {
    expect(() => extractJsonText('not json at all')).toThrow(ModelWaterfallError);
    expect(() => extractJsonText('broken {a: 1} and [nope')).toThrow(ModelWaterfallError);
  });
});

describe('runJsonWaterfall', () => {
  it('tries gemini-4-hydrogen first for strong tier and stops on first success', async () => {
    const urls: string[] = [];
    const image: InlineImage = { mimeType: 'image/jpeg', base64: 'AQID' };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), {
        status: 200,
      });
    }) as typeof fetch;

    const out = await runJsonWaterfall({ prompt: 'test', jsonSchema: {}, env: baseEnv, tier: 'strong', image });
    expect(out).toBe('{"ok":true}');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain(`/models/${GEMINI_4_HYDROGEN}:generateContent`);
  });

  it('includes every inline image in the Gemini request body when images array is passed', async () => {
    const bodies: string[] = [];
    const img1: InlineImage = { mimeType: 'image/jpeg', base64: 'AQID' };
    const img2: InlineImage = { mimeType: 'image/png', base64: 'BAUG' };
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), {
        status: 200,
      });
    }) as typeof fetch;

    await runJsonWaterfall({ prompt: 'compare', jsonSchema: {}, env: baseEnv, tier: 'strong', images: [img1, img2] });
    expect(bodies).toHaveLength(1);
    const parsed = JSON.parse(bodies[0] ?? '{}') as {
      contents: Array<{ parts: Array<{ text?: string; inline_data?: { mime_type: string; data: string } }> }>;
    };
    expect(parsed.contents[0]?.parts).toEqual([
      { text: 'compare' },
      { inline_data: { mime_type: 'image/jpeg', data: 'AQID' } },
      { inline_data: { mime_type: 'image/png', data: 'BAUG' } },
    ]);
  });

  it('cascades through strong Gemini, lite Gemini, Groq, and OpenRouter on 429/503', async () => {
    const attempted: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        const model = decodeURIComponent(url.split('/models/')[1]?.split(':')[0] ?? '');
        attempted.push(`gemini:${model}`);
        return new Response('rate limited', { status: model === GEMINI_4_HYDROGEN ? 429 : 503 });
      }
      if (url.includes('api.groq.com')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        attempted.push(`groq:${parsed.model}`);
        return new Response('overloaded', { status: 503 });
      }
      if (url.includes('openrouter.ai')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        attempted.push(`openrouter:${parsed.model}`);
        return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"from":"openrouter"}\n```' } }] }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const out = await runJsonWaterfall({ prompt: 'test', jsonSchema: {}, env: baseEnv, tier: 'strong' });
    expect(JSON.parse(out)).toEqual({ from: 'openrouter' });
    expect(attempted).toEqual([
      `gemini:${GEMINI_4_HYDROGEN}`,
      `gemini:${GEMINI_38_FLASH}`,
      `gemini:${GEMINI_37_FLASH}`,
      `gemini:${GEMINI_36_FLASH}`,
      `gemini:${GEMINI_35_FLASH_LITE}`,
      `gemini:${GEMINI_31_FLASH_LITE}`,
      `groq:${GROQ_GPT_OSS_MODEL}`,
      `openrouter:${OPENROUTER_FREE_MODEL}`,
    ]);
  });

  it('never escalates lite tier to strong models when all lite models fail', async () => {
    const attempted: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        const model = decodeURIComponent(url.split('/models/')[1]?.split(':')[0] ?? '');
        attempted.push(model);
        return new Response('busy', { status: 429 });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      attempted.push(parsed.model);
      return new Response('busy', { status: 503 });
    }) as typeof fetch;

    const err = await runJsonWaterfall({
      prompt: 'test',
      jsonSchema: {},
      env: { GEMINI_API_KEY: baseEnv.GEMINI_API_KEY, GROQ_API_KEY: baseEnv.GROQ_API_KEY },
      tier: 'lite',
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ModelWaterfallError);
    expect(attempted).toEqual([GEMINI_35_FLASH_LITE, GEMINI_31_FLASH_LITE, GROQ_GPT_OSS_MODEL]);
    expect(STRONG_GEMINI_MODELS.length).toBeGreaterThan(0);
    for (const strongModel of STRONG_GEMINI_MODELS) {
      expect(attempted).not.toContain(strongModel);
    }
  });

  it('never leaks API keys in thrown error messages and skips unconfigured optional providers', async () => {
    const attempted: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      attempted.push(url);
      return new Response(`bad key=${baseEnv.GEMINI_API_KEY}`, { status: 500 });
    }) as typeof fetch;

    const err = await runJsonWaterfall({
      prompt: 'test',
      jsonSchema: {},
      env: { GEMINI_API_KEY: baseEnv.GEMINI_API_KEY },
      tier: 'lite',
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ModelWaterfallError);
    expect(String((err as Error).message)).not.toContain(baseEnv.GEMINI_API_KEY!);
    expect(attempted).toHaveLength(2);
  });

  it('fails fast on non-retryable 400 client errors without cascading', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response('invalid schema', { status: 400 });
    }) as typeof fetch;

    await expect(
      runJsonWaterfall({ prompt: 'test', jsonSchema: {}, env: baseEnv, tier: 'strong' }),
    ).rejects.toThrow(ModelWaterfallError);
    expect(calls).toBe(1);
  });
});
