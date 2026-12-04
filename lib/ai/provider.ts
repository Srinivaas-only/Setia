/**
 * lib/ai/provider.ts — AIProvider interface + env-driven selection (TECH §6.1).
 *
 * Money rule reminder: this file handles no money.
 */

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type CompleteOpts = {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  purpose: 'extract' | 'change' | 'question' | 'reply' | 'ratecard_import';
};
export type TranscribeResult = {
  text: string;
  language: 'ms' | 'en' | 'mixed' | null;
  segments: { start_s: number; end_s: number; text: string }[];
  provider: string;
  duration_s: number | null;
};

export interface AIProvider {
  readonly name: string; // 'ilmu' | 'openai_compat' | 'mock'
  readonly capabilities: { asr: boolean; vision: boolean; jsonMode: boolean; acceptsAudio: string[] };
  transcribe(audio: Uint8Array, mime: string, opts?: { languageHint?: 'ms' | 'en' | 'auto' }): Promise<TranscribeResult>;
  complete(messages: ChatMessage[], opts: CompleteOpts): Promise<{ text: string; usage?: { in: number; out: number } }>;
  completeVision?(
    messages: ChatMessage[],
    image: { bytes: Uint8Array; mime: string },
    opts: CompleteOpts,
  ): Promise<{ text: string }>;
}

import { serverEnv } from '../env';
import { makeIlmuProvider } from './ilmu';
import { makeOpenAICompatProvider } from './openai-compat';
import { mockProvider } from './mock';

const byName: Record<string, () => AIProvider> = {
  ilmu: () => makeIlmuProvider(),
  openai_compat: () => makeOpenAICompatProvider(),
  mock: () => mockProvider,
};

/** LLM for extract/change/question/reply (env AI_PROVIDER, default ilmu). */
export function getLLM(): AIProvider {
  const env = serverEnv();
  const factory = byName[env.AI_PROVIDER];
  return factory ? factory() : makeIlmuProvider();
}

/** ASR provider (env ASR_PROVIDER, default ilmu). */
export function getASR(): AIProvider {
  const env = serverEnv();
  const factory = byName[env.ASR_PROVIDER];
  return factory ? factory() : makeIlmuProvider();
}

/**
 * Vision provider for rate-card photos (TECH §6.1): ILMU unless switched.
 * null => photo import disabled; CSV import still works.
 */
export function getVision(): AIProvider | null {
  const env = serverEnv();
  if (env.ASR_PROVIDER === 'mock' || env.AI_PROVIDER === 'mock') {
    // In mock mode tests/CI never do live vision; keep the mock provider so
    // photo-import code paths can be exercised deterministically.
    return mockProvider;
  }
  const p = env.AI_PROVIDER === 'openai_compat' ? makeOpenAICompatProvider() : makeIlmuProvider();
  return p.capabilities.vision ? p : null;
}
