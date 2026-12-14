/**
 * modelWaterfall.ts — Runtime-agnostic LLM model waterfall for Gemini, Groq, and OpenRouter.
 * Mirrors backend/llm_config.py and backend/llm_calls.py (Cloudflare Pages Functions & Node).
 */

export type LlmProvider = 'gemini' | 'groq' | 'openrouter';
export type ModelTier = 'strong' | 'lite';

export interface WaterfallEntry {
  provider: LlmProvider;
  model: string;
  multimodal: boolean;
}

export interface InlineImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
}

export interface WaterfallEnv {
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  APP_ORIGIN?: string;
}

export interface AttemptRecord {
  provider: LlmProvider;
  model: string;
  status: number;
}

export interface RunWaterfallOptions {
  prompt: string;
  jsonSchema: Record<string, unknown>;
  env: WaterfallEnv;
  tier?: ModelTier;
  image?: InlineImage;
  images?: InlineImage[];
  timeoutMs?: number;
}

const GEMINI_HOST = 'https://generativelanguage.googleapis.com';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_TIMEOUT_MS = 25_000;
const COOLDOWN_503_MS = 120_000;
const COOLDOWN_429_MS = 60_000;

export const GEMINI_4_HYDROGEN = 'gemini-4-hydrogen';
export const GEMINI_38_FLASH = 'gemini-3.8-flash';
export const GEMINI_37_FLASH = 'gemini-3.7-flash';
export const GEMINI_36_FLASH = 'gemini-3.6-flash';
export const GEMINI_35_FLASH_LITE = 'gemini-3.5-flash-lite';
export const GEMINI_31_FLASH_LITE = 'gemini-3.1-flash-lite';
export const GROQ_GPT_OSS_MODEL = 'openai/gpt-oss-120b';
export const OPENROUTER_FREE_MODEL = 'openrouter/free';

export const STRONG_GEMINI_MODELS: readonly string[] = [
  GEMINI_4_HYDROGEN,
  GEMINI_38_FLASH,
  GEMINI_37_FLASH,
  GEMINI_36_FLASH,
];

export const STRONG_WATERFALL: readonly WaterfallEntry[] = [
  { provider: 'gemini', model: GEMINI_4_HYDROGEN, multimodal: true },
  { provider: 'gemini', model: GEMINI_38_FLASH, multimodal: true },
  { provider: 'gemini', model: GEMINI_37_FLASH, multimodal: true },
  { provider: 'gemini', model: GEMINI_36_FLASH, multimodal: true },
  { provider: 'gemini', model: GEMINI_35_FLASH_LITE, multimodal: true },
  { provider: 'gemini', model: GEMINI_31_FLASH_LITE, multimodal: true },
  { provider: 'groq', model: GROQ_GPT_OSS_MODEL, multimodal: false },
  { provider: 'openrouter', model: OPENROUTER_FREE_MODEL, multimodal: false },
];

/** Lite tier never escalates to strong models; if all lite entries fail, fail unavailable. */
export const LITE_WATERFALL: readonly WaterfallEntry[] = [
  { provider: 'gemini', model: GEMINI_35_FLASH_LITE, multimodal: true },
  { provider: 'gemini', model: GEMINI_31_FLASH_LITE, multimodal: true },
  { provider: 'groq', model: GROQ_GPT_OSS_MODEL, multimodal: false },
  { provider: 'openrouter', model: OPENROUTER_FREE_MODEL, multimodal: false },
];

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const STRONG_GEMINI_SET = new Set(STRONG_GEMINI_MODELS);
const modelCooldownUntil = new Map<string, number>();

export function markModelOverloaded(model: string, cooldownMs = COOLDOWN_429_MS): void {
  if (!model) return;
  modelCooldownUntil.set(model, Date.now() + Math.max(1_000, cooldownMs));
}

export function isModelOverloaded(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (until === undefined) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

export function clearModelCooldowns(model?: string): void {
  if (model) {
    modelCooldownUntil.delete(model);
    return;
  }
  modelCooldownUntil.clear();
}

/** Error whose message is safe to log; never carries upstream response bodies or API keys. */
export class ModelWaterfallError extends Error {
  readonly status: number;
  readonly attempts: AttemptRecord[];

  constructor(message: string, status = 502, attempts: AttemptRecord[] = []) {
    super(message);
    this.name = 'ModelWaterfallError';
    this.status = status;
    this.attempts = attempts;
  }
}

export function getWaterfallEntries(
  tier: ModelTier,
  options: { multimodal?: boolean } = {},
): WaterfallEntry[] {
  const base = tier === 'strong' ? STRONG_WATERFALL : LITE_WATERFALL;
  const filtered = options.multimodal ? base.filter((entry) => entry.multimodal) : [...base];
  if (tier !== 'strong') return filtered;
  return filtered.filter((entry) => !(STRONG_GEMINI_SET.has(entry.model) && isModelOverloaded(entry.model)));
}

function tryParseJson(text: string): { ok: true } | { ok: false; error: unknown } {
  try {
    JSON.parse(text);
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Index of the bracket closing the one at `start`, skipping string contents; -1 if unbalanced. */
function matchingClose(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if ((ch === '}' || ch === ']') && --depth === 0) return i;
  }
  return -1;
}

/** [start, end] of the first balanced span opening with `openCh` that parses as JSON. */
function firstJsonSpan(text: string, openCh: '{' | '['): [number, number] | null {
  for (let start = text.indexOf(openCh); start !== -1; start = text.indexOf(openCh, start + 1)) {
    const end = matchingClose(text, start);
    if (end !== -1 && tryParseJson(text.slice(start, end + 1)).ok) return [start, end];
  }
  return null;
}

/** Extracts valid JSON from raw model output that may include <think> blocks or code fences. */
export function extractJsonText(raw: string): string {
  const stripped = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(stripped);
  const candidate = fenceMatch?.[1] ? fenceMatch[1].trim() : stripped;

  if (tryParseJson(candidate).ok) return candidate;

  const obj = firstJsonSpan(candidate, '{');
  const arr = firstJsonSpan(candidate, '[');
  // An object inside an array belongs to the array; otherwise objects are the usual payload.
  const span = arr && (!obj || (arr[0] < obj[0] && obj[0] < arr[1])) ? arr : obj;
  if (span) return candidate.slice(span[0], span[1] + 1);
  throw new ModelWaterfallError('Model returned malformed JSON.', 502);
}

function readEnvKey(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Cloudflare Workers (workerd) rejects `redirect: 'error'` with a TypeError; use 'manual' and reject 3xx explicitly.
    const response = await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new ModelWaterfallError(`${providerLabel} returned an unexpected redirect.`, 502);
    }
    return response;
  } catch (err) {
    if (err instanceof ModelWaterfallError) throw err;
    throw new ModelWaterfallError(`${providerLabel} request failed or timed out.`, 504);
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiEntry(
  model: string,
  apiKey: string,
  prompt: string,
  jsonSchema: Record<string, unknown>,
  timeoutMs: number,
  images: InlineImage[] = [],
): Promise<string> {
  // Fixed host; model fills one encoded path segment and the API key travels in a header.
  const url = `${GEMINI_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  for (const image of images) {
    parts.push({ inline_data: { mime_type: image.mimeType, data: image.base64 } });
  }

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: jsonSchema,
          temperature: 0.2,
        },
      }),
    },
    timeoutMs,
    'Gemini',
  );

  if (!response.ok) {
    throw new ModelWaterfallError(`Gemini API returned status ${response.status}.`, response.status);
  }

  let result: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  try {
    result = await response.json();
  } catch {
    throw new ModelWaterfallError('Gemini returned a malformed response.', 502);
  }

  const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new ModelWaterfallError('Empty response from Gemini.', 502);
  }
  return extractJsonText(text);
}

async function callOpenAiCompatibleEntry(
  provider: 'groq' | 'openrouter',
  model: string,
  apiKey: string,
  prompt: string,
  jsonSchema: Record<string, unknown>,
  timeoutMs: number,
  appOrigin?: string,
): Promise<string> {
  const url = provider === 'groq' ? GROQ_CHAT_URL : OPENROUTER_CHAT_URL;
  const label = provider === 'groq' ? 'Groq' : 'OpenRouter';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider === 'openrouter' && appOrigin) {
    headers['HTTP-Referer'] = appOrigin;
  }

  const body: Record<string, unknown> = {
    model,
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content: `Return only valid JSON matching this schema: ${JSON.stringify(jsonSchema)}`,
      },
      { role: 'user', content: prompt },
    ],
  };
  if (provider === 'groq') {
    body.response_format = { type: 'json_object' };
  }

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    timeoutMs,
    label,
  );

  if (!response.ok) {
    throw new ModelWaterfallError(`${label} API returned status ${response.status}.`, response.status);
  }

  let result: { choices?: Array<{ message?: { content?: string } }> };
  try {
    result = await response.json();
  } catch {
    throw new ModelWaterfallError(`${label} returned a malformed response.`, 502);
  }

  const content = result.choices?.[0]?.message?.content;
  if (!content) {
    throw new ModelWaterfallError(`Empty response from ${label}.`, 502);
  }
  return extractJsonText(content);
}

function keyForProvider(provider: LlmProvider, env: WaterfallEnv): string {
  switch (provider) {
    case 'gemini':
      return readEnvKey(env.GEMINI_API_KEY);
    case 'groq':
      return readEnvKey(env.GROQ_API_KEY);
    case 'openrouter':
      return readEnvKey(env.OPENROUTER_API_KEY);
  }
}

function isRetryableFailure(err: ModelWaterfallError, tier: ModelTier, entry: WaterfallEntry): boolean {
  if (RETRYABLE_STATUSES.has(err.status)) return true;
  // Malformed/empty JSON or a missing-key skip from an open-weight fallback should cascade;
  // bad client requests / invalid primary keys (400/401/403) should fail fast.
  if (err.status === 502) return true;
  return tier === 'strong' && entry.provider !== 'gemini' && err.status >= 400;
}

export async function runJsonWaterfall(options: RunWaterfallOptions): Promise<string> {
  const tier = options.tier ?? 'strong';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const images: InlineImage[] = options.images?.length ? options.images : options.image ? [options.image] : [];
  const entries = getWaterfallEntries(tier, { multimodal: images.length > 0 });
  const geminiKey = readEnvKey(options.env.GEMINI_API_KEY);
  const groqKey = readEnvKey(options.env.GROQ_API_KEY);
  const openRouterKey = readEnvKey(options.env.OPENROUTER_API_KEY);

  if (!geminiKey && !groqKey && !openRouterKey) {
    throw new Error('GEMINI_API_KEY environment variable is required.');
  }

  const attempts: AttemptRecord[] = [];
  let lastError: ModelWaterfallError | null = null;

  for (const entry of entries) {
    const apiKey = keyForProvider(entry.provider, options.env);
    if (!apiKey) continue;

    try {
      switch (entry.provider) {
        case 'gemini':
          return await callGeminiEntry(
            entry.model,
            apiKey,
            options.prompt,
            options.jsonSchema,
            timeoutMs,
            images,
          );
        case 'groq':
        case 'openrouter':
          return await callOpenAiCompatibleEntry(
            entry.provider,
            entry.model,
            apiKey,
            options.prompt,
            options.jsonSchema,
            timeoutMs,
            readEnvKey(options.env.APP_ORIGIN) || undefined,
          );
      }
    } catch (caught) {
      const err =
        caught instanceof ModelWaterfallError
          ? caught
          : new ModelWaterfallError('Model waterfall attempt failed.', 502);

      attempts.push({ provider: entry.provider, model: entry.model, status: err.status });
      lastError = err;

      if (entry.provider === 'gemini' && STRONG_GEMINI_SET.has(entry.model)) {
        if (err.status === 429) markModelOverloaded(entry.model, COOLDOWN_429_MS);
        else if (err.status === 503 || err.status === 504) markModelOverloaded(entry.model, COOLDOWN_503_MS);
      }

      if (!isRetryableFailure(err, tier, entry)) {
        throw new ModelWaterfallError(err.message, err.status, attempts);
      }
    }
  }

  if (lastError) {
    throw new ModelWaterfallError(lastError.message, lastError.status, attempts);
  }
  throw new Error('GEMINI_API_KEY environment variable is required.');
}
