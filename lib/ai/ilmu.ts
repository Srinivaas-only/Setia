/**
 * lib/ai/ilmu.ts — ILMU adapter (TECH §6.1, RESEARCH §1 verified 4 Dec 2026).
 * OpenAI-compatible SDK with baseURL = ILMU_BASE_URL for both chat and ASR.
 *
 * Retry policy (spec-exact):
 *  - retry (up to 2×) on 5xx, timeout, and 429 with x-ilmu-error-code
 *    = rate_limit.exceeded (backoff 500 ms / 1500 ms + jitter, or Retry-After
 *    when larger);
 *  - NEVER retry 429 billing.token_quota_exhausted or 402 billing.no_allocation
 *    → throws PROVIDER_QUOTA_EXHAUSTED;
 *  - process-local token bucket keeps ILMU calls ≤ 50 RPM per model.
 *
 * Money rule reminder: no money is handled here.
 */

import OpenAI, { APIError } from 'openai';
import type { AIProvider, ChatMessage, CompleteOpts, TranscribeResult } from './provider';
import { serverEnv } from '../env';

export const PROVIDER_QUOTA_EXHAUSTED = 'PROVIDER_QUOTA_EXHAUSTED';

const LLM_TIMEOUT_MS = 60_000;
const ASR_TIMEOUT_MS = 180_000;
const VISION_TIMEOUT_MS = 90_000;
const MAX_ATTEMPTS = 3; // initial + 2 retries

/** acceptsAudio — TECH §6.1 verbatim list. */
const ACCEPTS_AUDIO = [
  'audio/ogg', 'audio/opus', 'audio/webm', 'audio/mp4', 'audio/m4a',
  'audio/x-m4a', 'audio/mpeg', 'audio/wav', 'audio/flac',
] as const;

/** Filename forced per mime (TECH §6.1: .opus → .ogg rename; webm/m4a named). */
export function audioFilename(mime: string): string {
  switch (mime) {
    case 'audio/ogg':
    case 'audio/opus':
      return 'voice.ogg';
    case 'audio/webm':
      return 'voice.webm';
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'voice.m4a';
    case 'audio/mpeg':
      return 'voice.mp3';
    case 'audio/wav':
      return 'voice.wav';
    case 'audio/flac':
      return 'voice.flac';
    default:
      return 'voice.bin';
  }
}

export type ErrorKind =
  | 'server'      // 5xx → retry
  | 'timeout'     // connection timeout → retry
  | 'connection'  // connection failure → retry
  | 'rate_limit'  // 429 rate_limit.exceeded → retry after Retry-After
  | 'quota'       // billing errors → NEVER retry
  | 'client'      // 4xx other → no retry
  | 'unknown';

export type ErrorClass =
  | { retry: true; kind: 'server' | 'timeout' | 'connection' | 'rate_limit'; retryAfterMs?: number }
  | { retry: false; kind: 'quota'; fatal: string }
  | { retry: false; kind: 'client' | 'unknown' };

/** Header lookup that tolerates Headers objects and plain records. */
function headerValue(headers: Headers | Record<string, string> | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
  const rec = headers as Record<string, string>;
  const key = Object.keys(rec).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? rec[key]! : null;
}

/** Classify an error for the retry policy. */
export function classifyError(err: unknown): ErrorClass {
  if (err instanceof APIError) {
    const ilmuCode = headerValue(err.headers, 'x-ilmu-error-code');
    if (err.status === 429 && ilmuCode === 'rate_limit.exceeded') {
      const retryAfter = headerValue(err.headers, 'retry-after');
      const retryAfterMs = retryAfter ? Number(retryAfter) * 1000 : undefined;
      return { retry: true, kind: 'rate_limit', ...(retryAfterMs && Number.isFinite(retryAfterMs) ? { retryAfterMs } : {}) };
    }
    if ((err.status === 429 && ilmuCode === 'billing.token_quota_exhausted') || err.status === 402) {
      return { retry: false, kind: 'quota', fatal: PROVIDER_QUOTA_EXHAUSTED };
    }
    if (err.status !== undefined && err.status >= 500) return { retry: true, kind: 'server' };
    return { retry: false, kind: 'client' };
  }
  const name = (err as { name?: string }).name ?? '';
  if (name === 'APIConnectionTimeoutError') return { retry: true, kind: 'timeout' };
  if (name === 'APIConnectionError') return { retry: true, kind: 'connection' };
  return { retry: false, kind: 'unknown' };
}

/** Process-local fixed-window token bucket: ≤ 50 requests/min per model. */
export interface TokenBucket {
  /** Returns ms to wait before the call is allowed (0 = now). */
  take(model: string, nowMs: number): number;
}
export function tokenBucket(limitPerMin = 50): TokenBucket {
  const windows = new Map<string, { windowStart: number; count: number }>();
  return {
    take(model, nowMs) {
      const windowStart = Math.floor(nowMs / 60_000) * 60_000;
      const cur = windows.get(model);
      if (!cur || cur.windowStart !== windowStart) {
        windows.set(model, { windowStart, count: 1 });
        return 0;
      }
      if (cur.count < limitPerMin) {
        cur.count += 1;
        return 0;
      }
      return windowStart + 60_000 - nowMs;
    },
  };
}

const sharedBucket = tokenBucket();

/** Backoff for retry attempt n (0-based): 500 ms, 1500 ms, + jitter. */
const defaultBackoffMs = (attempt: number): number =>
  (attempt === 0 ? 500 : 1500) + Math.floor(Math.random() * 100);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Injectable call shapes (tests pass fakes; production uses the OpenAI SDK).

export type ChatCall = (
  messages: ChatMessage[],
  opts: {
    model: string;
    temperature: number;
    max_tokens?: number;
    response_format?: { type: 'json_object' | 'json_schema'; json_schema?: { name: string; schema: Record<string, unknown>; strict?: boolean } };
    reasoning_effort?: 'low';
    timeout: number;
  },
) => Promise<{
  choices: { message: { content: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}>;

export type TranscribeCall = (
  file: { name: string; type: string; bytes: Uint8Array },
  opts: { model: string; language?: 'en' | 'ms' | 'zh'; prompt?: string; response_format?: 'json'; timeout: number },
) => Promise<{ text: string; language?: string | null; duration?: number | null; segments?: unknown[] }>;

export interface IlmuDeps {
  chat: ChatCall;
  transcribe: TranscribeCall;
  backoffMs?: (attempt: number) => number;
  bucket?: TokenBucket;
}

/** Factory with injectable calls so tests never hit the network. */
export function makeIlmuProvider(deps?: IlmuDeps): AIProvider {
  const env = serverEnv();
  const backoffMs = deps?.backoffMs ?? defaultBackoffMs;
  const bucket = deps?.bucket ?? sharedBucket;

  const makeSdkCalls = (): { chat: ChatCall; transcribe: TranscribeCall } => {
    if (deps) return { chat: deps.chat, transcribe: deps.transcribe };
    const client = new OpenAI({
      baseURL: env.ILMU_BASE_URL,
      apiKey: env.ILMU_API_KEY || 'missing-key',
      maxRetries: 0, // retries handled here, per spec
    });
    const chat: ChatCall = async (messages, opts) =>
      client.chat.completions.create(
        {
          model: opts.model,
          messages,
          temperature: opts.temperature,
          ...(opts.max_tokens !== undefined ? { max_tokens: opts.max_tokens } : {}),
          ...(opts.response_format
            ? { response_format: opts.response_format as { type: 'json_object' } }
            : {}),
          ...(opts.reasoning_effort ? { reasoning_effort: opts.reasoning_effort } : {}),
        },
        { timeout: opts.timeout },
      ) as unknown as ReturnType<ChatCall>;
    const transcribe: TranscribeCall = async (file, opts) =>
      client.audio.transcriptions.create(
        {
          file: new File([file.bytes as unknown as BlobPart], file.name, { type: file.type }),
          model: opts.model,
          ...(opts.language ? { language: opts.language } : {}),
          ...(opts.prompt ? { prompt: opts.prompt } : {}),
          ...(opts.response_format ? { response_format: opts.response_format } : {}),
        },
        { timeout: opts.timeout },
      ) as unknown as ReturnType<TranscribeCall>;
    return { chat, transcribe };
  };

  const { chat, transcribe } = makeSdkCalls();

  /** Generic retry wrapper applying the spec retry policy + token bucket. */
  async function withRetry<T>(model: string, purpose: string, fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    for (;;) {
      const wait = bucket.take(model, Date.now());
      if (wait > 0) await sleep(wait);
      try {
        return await fn();
      } catch (err) {
        const cls = classifyError(err);
        const ilmuCode = err instanceof APIError ? headerValue(err.headers, 'x-ilmu-error-code') : null;
        if (cls.retry && attempt < MAX_ATTEMPTS - 1) {
          const ra = cls.kind === 'rate_limit' && 'retryAfterMs' in cls ? (cls.retryAfterMs ?? 0) : 0;
          const backoff = Math.max(backoffMs(attempt), ra);
          console.info(
            JSON.stringify({ purpose, provider: 'ilmu', model, ok: false, attempt: attempt + 1, kind: cls.kind, ilmu_error_code: ilmuCode }),
          );
          await sleep(backoff);
          attempt += 1;
          continue;
        }
        if (cls.kind === 'quota') {
          console.error(JSON.stringify({ purpose, provider: 'ilmu', model, ok: false, kind: 'quota', ilmu_error_code: ilmuCode }));
          throw new Error(PROVIDER_QUOTA_EXHAUSTED);
        }
        throw err;
      }
    }
  }

  const temperatureFor = (opts: CompleteOpts): number =>
    opts.temperature ?? (opts.purpose === 'reply' ? 0.4 : 0);

  const provider: AIProvider = {
    name: 'ilmu',
    capabilities: {
      asr: true,
      vision: true,
      jsonMode: true,
      acceptsAudio: [...ACCEPTS_AUDIO],
    },

    async complete(messages, opts) {
      const model = env.ILMU_LLM_MODEL;
      return withRetry(model, opts.purpose, async () => {
        const res = await chat(messages, {
          model,
          temperature: temperatureFor(opts),
          ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
          // §6.2: adapter may send json_schema; the minimal adapter-level
          // guarantee is json_object when opts.json — completeJSON owns the
          // schema → object fallback dance.
          ...(opts.json ? { response_format: { type: 'json_object' as const } } : {}),
          reasoning_effort: 'low',
          timeout: opts.timeoutMs ?? LLM_TIMEOUT_MS,
        });
        return {
          text: res.choices[0]?.message?.content ?? '',
          ...(res.usage
            ? { usage: { in: res.usage.prompt_tokens ?? 0, out: res.usage.completion_tokens ?? 0 } }
            : {}),
        };
      });
    },

    async transcribe(audio, mime, transcribeOpts) {
      const model = env.ILMU_ASR_MODEL;
      return withRetry(model, 'asr', async () => {
        const filename = audioFilename(mime);
        const res = await transcribe(
          { name: filename, type: mime, bytes: audio },
          {
            model,
            // omit language for code-switched notes (auto) — TECH §6.1
            ...(transcribeOpts?.languageHint && transcribeOpts.languageHint !== 'auto'
              ? { language: transcribeOpts.languageHint }
              : {}),
            response_format: 'json',
            timeout: ASR_TIMEOUT_MS,
          },
        );
        const out: TranscribeResult = {
          text: res.text,
          language: null,
          segments: (res.segments as TranscribeResult['segments']) ?? [],
          provider: 'ilmu',
          duration_s: res.duration ?? null,
        };
        return out;
      });
    },

    async completeVision(messages, image, opts) {
      const model = env.ILMU_VISION_MODEL;
      // Data-URL image part (TECH §6.1: ilmu-vision-v1.3 via chat completions)
      const b64 = Buffer.from(image.bytes).toString('base64');
      const dataUrl = `data:${image.mime};base64,${b64}`;
      const content = messages.map((m) => {
        if (m.role === 'user') {
          return {
            role: 'user' as const,
            content: [
              { type: 'text' as const, text: m.content },
              { type: 'image_url' as const, image_url: { url: dataUrl } },
            ],
          };
        }
        return { role: m.role, content: m.content };
      });
      return withRetry(model, opts.purpose, async () => {
        const res = await chat(content as unknown as ChatMessage[], {
          model,
          temperature: temperatureFor(opts),
          ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
          ...(opts.json ? { response_format: { type: 'json_object' as const } } : {}),
          reasoning_effort: 'low',
          timeout: opts.timeoutMs ?? VISION_TIMEOUT_MS,
        });
        return { text: res.choices[0]?.message?.content ?? '' };
      });
    },
  };

  return provider;
}
