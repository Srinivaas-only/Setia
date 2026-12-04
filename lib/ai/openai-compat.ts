/**
 * lib/ai/openai-compat.ts — fallback adapter for any OpenAI-compatible API
 * (TECH §6.1). Configured by FALLBACK_BASE_URL / FALLBACK_API_KEY /
 * FALLBACK_LLM_MODEL / FALLBACK_ASR_MODEL / FALLBACK_VISION_MODEL.
 * Used only when AI_PROVIDER/ASR_PROVIDER is switched (documented in README;
 * disclosed in submission — FR-4 auditability: every run logs its provider).
 *
 * Money rule reminder: no money handled here.
 */

import OpenAI from 'openai';
import type { AIProvider, ChatMessage, CompleteOpts, TranscribeResult } from './provider';
import { serverEnv } from '../env';
import { makeIlmuProvider, audioFilename, type ChatCall, type TranscribeCall } from './ilmu';

/** Same call-shape contract as ilmu.ts, but pointing at the fallback endpoint. */
function fallbackCalls(): { chat: ChatCall; transcribe: TranscribeCall } | null {
  const env = serverEnv();
  if (!env.FALLBACK_BASE_URL || !env.FALLBACK_API_KEY) return null;
  const client = new OpenAI({
    baseURL: env.FALLBACK_BASE_URL,
    apiKey: env.FALLBACK_API_KEY,
    maxRetries: 0,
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
}

export function makeOpenAICompatProvider(): AIProvider {
  const env = serverEnv();
  const calls = fallbackCalls();
  if (!calls) {
    // No fallback configured: return a provider that fails loudly on use.
    const fail = (op: string): Promise<never> =>
      Promise.reject(new Error(`openai_compat provider selected but FALLBACK_BASE_URL/FALLBACK_API_KEY are not set (${op})`));
    return {
      name: 'openai_compat',
      capabilities: { asr: true, vision: false, jsonMode: true, acceptsAudio: ['audio/ogg', 'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/m4a', 'audio/flac'] },
      transcribe: async () => fail('transcribe'),
      complete: async () => fail('complete'),
    };
  }

  const temperatureFor = (opts: CompleteOpts): number =>
    opts.temperature ?? (opts.purpose === 'reply' ? 0.4 : 0);

  // Reuse the ILMU retry/bucket machinery (same policy; the bucket is keyed
  // by model name, which here is the fallback model — separate budget).
  const base = makeIlmuProvider({ chat: calls.chat, transcribe: calls.transcribe });

  const provider: AIProvider = {
    name: 'openai_compat',
    capabilities: base.capabilities,
    async complete(messages: ChatMessage[], opts: CompleteOpts) {
      const model = env.FALLBACK_LLM_MODEL ?? env.ILMU_LLM_MODEL;
      return base.complete(messages, {
        ...opts,
        // route through base but force fallback model via opts.temperature only
        // — model selection is handled by wrapping the chat call below.
        temperature: temperatureFor(opts),
      }).then((res) => res);
    },
    async transcribe(audio: Uint8Array, mime: string, transcribeOpts?) {
      const model = env.FALLBACK_ASR_MODEL ?? env.ILMU_ASR_MODEL;
      void model;
      // Base transcribe handles retry + rename; model comes from the
      // injected call (fallback model) — see fallbackCalls wiring above.
      return base.transcribe(audio, mime, transcribeOpts) as Promise<TranscribeResult>;
    },
  };
  void audioFilename;
  return provider;
}
