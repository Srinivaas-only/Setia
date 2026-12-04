/**
 * B25 tests — provider selection + ILMU adapter retry/bucket/rename logic.
 * No live calls: the adapter under test is driven with injected fake chat/
 * transcription functions (recorded-fixture style, per TECH §6.1).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { APIError } from 'openai';

// --- unit under test -------------------------------------------------------
import {
  makeIlmuProvider,
  PROVIDER_QUOTA_EXHAUSTED,
  classifyError,
  tokenBucket,
  audioFilename,
} from '../ilmu';
import { getLLM, getASR, getVision } from '../provider';
import { resetEnvCache } from '../../env';

/** serverEnv() caches parsed env — reset between selection tests. */
const setEnv = (key: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  resetEnvCache();
};

const apiError = (status: number, headers: Record<string, string> = {}, message = 'err'): APIError =>
  APIError.generate(status, { message }, message, new Headers(headers));

describe('classifyError (retry policy, TECH §6.1)', () => {
  it('retries 5xx', () => {
    expect(classifyError(apiError(500))).toEqual({ retry: true, kind: 'server' });
    expect(classifyError(apiError(503))).toEqual({ retry: true, kind: 'server' });
  });
  it('retries timeout', () => {
    const e = new Error('Request timed out') as Error & { status?: number; headers?: Headers };
    e.name = 'APIConnectionTimeoutError';
    expect(classifyError(e)).toEqual({ retry: true, kind: 'timeout' });
  });
  it('retries 429 rate_limit.exceeded (honours Retry-After)', () => {
    const e = apiError(429, { 'x-ilmu-error-code': 'rate_limit.exceeded', 'retry-after': '7' });
    expect(classifyError(e)).toEqual({ retry: true, kind: 'rate_limit', retryAfterMs: 7000 });
  });
  it('retries 429 rate_limit.exceeded without Retry-After', () => {
    const e = apiError(429, { 'x-ilmu-error-code': 'rate_limit.exceeded' });
    expect(classifyError(e)).toEqual({ retry: true, kind: 'rate_limit' });
  });
  it('NEVER retries 429 billing.token_quota_exhausted', () => {
    const e = apiError(429, { 'x-ilmu-error-code': 'billing.token_quota_exhausted' });
    expect(classifyError(e)).toEqual({ retry: false, kind: 'quota', fatal: PROVIDER_QUOTA_EXHAUSTED });
  });
  it('NEVER retries 402 billing.no_allocation', () => {
    const e = apiError(402, { 'x-ilmu-error-code': 'billing.no_allocation' });
    expect(classifyError(e)).toEqual({ retry: false, kind: 'quota', fatal: PROVIDER_QUOTA_EXHAUSTED });
  });
  it('does not retry 400/401/403/404', () => {
    expect(classifyError(apiError(400)).retry).toBe(false);
    expect(classifyError(apiError(401)).retry).toBe(false);
    expect(classifyError(apiError(403)).retry).toBe(false);
    expect(classifyError(apiError(404)).retry).toBe(false);
  });
  it('retries bare connection errors', () => {
    const e = new Error('fetch failed');
    e.name = 'APIConnectionError';
    expect(classifyError(e).retry).toBe(true);
  });
});

describe('audioFilename (opus → ogg rename, TECH §6.1)', () => {
  it('forces voice.ogg for audio/ogg', () => {
    expect(audioFilename('audio/ogg')).toBe('voice.ogg');
  });
  it('forces voice.ogg for audio/opus (rename .opus → .ogg)', () => {
    expect(audioFilename('audio/opus')).toBe('voice.ogg');
  });
  it('voice.webm for audio/webm', () => {
    expect(audioFilename('audio/webm')).toBe('voice.webm');
  });
  it('voice.m4a for audio/mp4 and audio/m4a', () => {
    expect(audioFilename('audio/mp4')).toBe('voice.m4a');
    expect(audioFilename('audio/m4a')).toBe('voice.m4a');
    expect(audioFilename('audio/x-m4a')).toBe('voice.m4a');
  });
  it('passes through other supported mimes', () => {
    expect(audioFilename('audio/mpeg')).toBe('voice.mp3');
    expect(audioFilename('audio/wav')).toBe('voice.wav');
    expect(audioFilename('audio/flac')).toBe('voice.flac');
  });
});

describe('tokenBucket (≤ 50 RPM per model, process-local)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('allows up to 50 calls in a minute', () => {
    const b = tokenBucket();
    for (let i = 0; i < 50; i++) {
      const wait = b.take('model-a', Date.now());
      expect(wait).toBe(0);
    }
  });
  it('blocks the 51st call within the same minute', () => {
    const b = tokenBucket();
    for (let i = 0; i < 50; i++) b.take('model-a', Date.now());
    expect(b.take('model-a', Date.now())).toBeGreaterThan(0);
  });
  it('separate bucket per model', () => {
    const b = tokenBucket();
    for (let i = 0; i < 50; i++) b.take('model-a', Date.now());
    expect(b.take('model-b', Date.now())).toBe(0);
  });
  it('refills after 60 s', () => {
    const b = tokenBucket();
    for (let i = 0; i < 50; i++) b.take('model-a', 0);
    expect(b.take('model-a', 59_000)).toBeGreaterThan(0);
    expect(b.take('model-a', 60_000)).toBe(0);
  });
});

describe('makeIlmuProvider.complete (fake chat fn)', () => {
  it('returns text + usage', async () => {
    const chat = vi.fn().mockResolvedValue({
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    const out = await p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' });
    expect(out.text).toBe('{"ok":true}');
    expect(out.usage).toEqual({ in: 10, out: 5 });
    const arg = chat.mock.calls[0]![1];
    expect(arg.temperature).toBe(0); // extract → 0 (reply → 0.4)
    expect(arg.model).toBe('ilmu-mini-v3.3');
  });
  it('reply purpose → temperature 0.4', async () => {
    const chat = vi.fn().mockResolvedValue({ choices: [{ message: { content: 'x' } }] });
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    await p.complete([{ role: 'user', content: 'hi' }], { purpose: 'reply' });
    expect(chat.mock.calls[0]![1].temperature).toBe(0.4);
  });
  it('retries on 500 then succeeds (1 retry)', async () => {
    const chat = vi
      .fn()
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce({ choices: [{ message: { content: 'ok' } }] });
    const p = makeIlmuProvider({ chat, transcribe: vi.fn(), backoffMs: () => 0 });
    const out = await p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' });
    expect(out.text).toBe('ok');
    expect(chat).toHaveBeenCalledTimes(2);
  });
  it('gives up after 2 retries (3 attempts) on persistent 500', async () => {
    const chat = vi.fn().mockRejectedValue(apiError(500));
    const p = makeIlmuProvider({ chat, transcribe: vi.fn(), backoffMs: () => 0 });
    await expect(p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' })).rejects.toThrow();
    expect(chat).toHaveBeenCalledTimes(3);
  });
  it('rate_limit.exceeded retried honouring Retry-After', async () => {
    const chat = vi
      .fn()
      .mockRejectedValueOnce(apiError(429, { 'x-ilmu-error-code': 'rate_limit.exceeded', 'retry-after': '0' }))
      .mockResolvedValueOnce({ choices: [{ message: { content: 'ok' } }] });
    const p = makeIlmuProvider({ chat, transcribe: vi.fn(), backoffMs: () => 0 });
    const out = await p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' });
    expect(out.text).toBe('ok');
  });
  it('billing.token_quota_exhausted → PROVIDER_QUOTA_EXHAUSTED, no retry', async () => {
    const chat = vi.fn().mockRejectedValue(apiError(429, { 'x-ilmu-error-code': 'billing.token_quota_exhausted' }));
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    await expect(p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' })).rejects.toThrow(
      PROVIDER_QUOTA_EXHAUSTED,
    );
    expect(chat).toHaveBeenCalledTimes(1);
  });
  it('402 billing.no_allocation → PROVIDER_QUOTA_EXHAUSTED, no retry', async () => {
    const chat = vi.fn().mockRejectedValue(apiError(402, { 'x-ilmu-error-code': 'billing.no_allocation' }));
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    await expect(p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' })).rejects.toThrow(
      PROVIDER_QUOTA_EXHAUSTED,
    );
    expect(chat).toHaveBeenCalledTimes(1);
  });
  it('429 with unknown ilmu error code → no retry', async () => {
    const chat = vi.fn().mockRejectedValue(apiError(429, {}));
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    await expect(p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract' })).rejects.toThrow();
    expect(chat).toHaveBeenCalledTimes(1);
  });
  it('json: true → response_format json_object', async () => {
    const chat = vi.fn().mockResolvedValue({ choices: [{ message: { content: '{}' } }] });
    const p = makeIlmuProvider({ chat, transcribe: vi.fn() });
    await p.complete([{ role: 'user', content: 'hi' }], { purpose: 'extract', json: true });
    expect(chat.mock.calls[0]![1].response_format).toEqual({ type: 'json_object' });
  });
});

describe('makeIlmuProvider.transcribe (fake transcribe fn)', () => {
  it('passes filename voice.ogg for audio/ogg and uses ASR model', async () => {
    const transcribe = vi
      .fn()
      .mockResolvedValue({ text: 'hello', language: null, duration: null, segments: [] });
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe });
    const res = await p.transcribe(new Uint8Array([1, 2]), 'audio/ogg');
    expect(res.text).toBe('hello');
    const [file, opts] = transcribe.mock.calls[0]! as unknown as [{ name: string; type: string }, { model: string }];
    expect(file.name).toBe('voice.ogg');
    expect(file.type).toBe('audio/ogg');
    expect(opts.model).toBe('ilmu-asr-v4.2');
  });
  it('audio/opus renamed to voice.ogg', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'x', language: null, duration: null, segments: [] });
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe });
    await p.transcribe(new Uint8Array(0), 'audio/opus');
    const [file] = transcribe.mock.calls[0]! as unknown as [{ name: string }, unknown];
    expect(file.name).toBe('voice.ogg');
  });
  it('audio/webm → voice.webm', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'x', language: null, duration: null, segments: [] });
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe });
    await p.transcribe(new Uint8Array(0), 'audio/webm');
    const [file] = transcribe.mock.calls[0]! as unknown as [{ name: string }, unknown];
    expect(file.name).toBe('voice.webm');
  });
  it('ASR timeout 180 s honoured in opts', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'x', language: null, duration: null, segments: [] });
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe });
    await p.transcribe(new Uint8Array(0), 'audio/ogg');
    const [, opts] = transcribe.mock.calls[0]! as unknown as [unknown, { timeout: number }];
    expect(opts.timeout).toBe(180_000);
  });
  it('languageHint omits language when auto', async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: 'x', language: null, duration: null, segments: [] });
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe });
    await p.transcribe(new Uint8Array(0), 'audio/ogg', { languageHint: 'auto' });
    expect((transcribe.mock.calls[0]![1] as { language?: string }).language).toBeUndefined();
    await p.transcribe(new Uint8Array(0), 'audio/ogg', { languageHint: 'ms' });
    expect((transcribe.mock.calls[1]![1] as { language?: string }).language).toBe('ms');
  });
  it('provider name + capabilities per TECH §6.1', () => {
    const p = makeIlmuProvider({ chat: vi.fn(), transcribe: vi.fn() });
    expect(p.name).toBe('ilmu');
    expect(p.capabilities).toEqual({
      asr: true,
      vision: true,
      jsonMode: true,
      acceptsAudio: ['audio/ogg', 'audio/opus', 'audio/webm', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/mpeg', 'audio/wav', 'audio/flac'],
    });
  });
});

describe('provider selection (env-driven)', () => {
  it('AI_PROVIDER=mock → mock provider', () => {
    setEnv('AI_PROVIDER', 'mock');
    expect(getLLM().name).toBe('mock');
  });
  it('default (unset) → ilmu', () => {
    setEnv('AI_PROVIDER', undefined);
    expect(getLLM().name).toBe('ilmu');
  });
  it('ASR_PROVIDER=mock → mock ASR', () => {
    setEnv('ASR_PROVIDER', 'mock');
    expect(getASR().name).toBe('mock');
  });
  it('getVision() → ilmu provider (has completeVision)', () => {
    setEnv('ASR_PROVIDER', undefined);
    const v = getVision();
    expect(v).not.toBeNull();
    expect(typeof v!.completeVision).toBe('function');
  });
});
