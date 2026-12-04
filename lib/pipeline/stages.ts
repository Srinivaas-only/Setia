/**
 * lib/pipeline/stages.ts — stage functions for the new-job flow
 * (TECH §9.3, B37). Each stage is a pure-ish function over injected
 * dependencies (ASR provider, LLM provider, workspace data) so the whole
 * pipeline is unit-testable without a DB (the DB adapter wires the same
 * stages to admin-client reads/writes).
 *
 * Money rule: stages pass engine output through; only the engine computes.
 */

import type { AIProvider } from '@/lib/ai/provider';
import { extractJobSpec, type ExtractResult } from '@/lib/ai/extract';
import { askQuestion } from '@/lib/ai/question';
import { languageSpans, detectLanguage } from '@/lib/ai/lang-words';
import { redact } from '@/lib/privacy/redact';
import { priceQuote } from '@/lib/engine/pricing';
import { checkCapacity } from '@/lib/engine/capacity';
import { findAmbiguities } from '@/lib/engine/ambiguities';
import { VerticalConfig } from '@/lib/domain/vertical-config';
import { prematch } from '@/lib/ai/catalogue';
import type { Catalogue, RuleSet, QuoteResult } from '@/lib/engine/types';
import type { JobSpec, Prematch } from '@/lib/domain/jobspec';
import type { Emit, PipelineEvent } from './emitter';

export type WorkspaceContext = {
  workspace_name: string;
  vertical_label: string;
  is_demo: boolean;
  config: Record<string, unknown>;
  extraction_hints: string[];
  catalogue: Catalogue;
  rules: RuleSet;
  inventory: { code: string; name: string; unit_label: string; quantity_owned: number; subrent_cost_sen: number | null; subrent_label: string | null; tight_threshold_bps: number }[];
  allocations: { inventory_code: string; quantity: number; start_date: string; end_date: string; booking_label: string; status: 'tentative' | 'confirmed' }[];
};

export type RunInput = {
  kind: 'text' | 'voice';
  text?: string; // for kind 'text' (already the raw transcript)
  audio?: Uint8Array; // for kind 'voice'
  audio_mime?: string;
  channel: string;
  message_date: string; // YYYY-MM-DD
  message_weekday: string;
  client_label: string | null;
};

export type StageTimings = Record<string, number>;

/** Compute 64 peaks 0..1 from raw audio bytes (deterministic, for the
 * waveform animation; real amplitude analysis is not needed at this size). */
export function computePeaks(audio: Uint8Array): number[] {
  const peaks: number[] = [];
  const bucket = Math.max(1, Math.floor(audio.length / 64));
  for (let i = 0; i < 64; i++) {
    let max = 0;
    for (let j = i * bucket; j < Math.min((i + 1) * bucket, audio.length); j++) {
      const v = audio[j]!;
      if (v > max) max = v;
    }
    peaks.push(Math.round((max / 255) * 100) / 100);
  }
  return peaks;
}

/** ASR stage: transcribe + redact + spans (TECH §9.3 lines 3–10). */
export async function asrStage(
  input: RunInput,
  asrProvider: AIProvider,
  emit: Emit,
  deleteAudio: () => Promise<void> | void,
): Promise<{ transcript: string; spans: { start: number; end: number; lang: 'ms' | 'en' }[]; language: 'ms' | 'en' | 'mixed'; ms: number }> {
  const t0 = Date.now();
  const audio = input.audio;
  const mime = input.audio_mime ?? 'audio/ogg';
  let peaks: number[] = [];
  let durationS = 0;

  if (input.kind === 'voice' && audio) {
    peaks = computePeaks(audio);
    durationS = Math.max(1, Math.round(audio.length / 32000)); // rough; ASR returns real duration
    emit({ type: 'audio.received', at: new Date().toISOString(), duration_s: durationS, peaks });
  }

  let transcript: string;
  try {
    if (input.kind === 'voice' && audio) {
      const res = await asrProvider.transcribe(audio, mime);
      transcript = redact(res.text);
      if (res.duration_s) durationS = res.duration_s;
    } else {
      transcript = redact(input.text ?? '');
    }
  } finally {
    // ALWAYS delete the raw audio (FR-3) — success or failure
    await deleteAudio();
  }

  const spans = languageSpans(transcript).map((s) => ({ start: s.start, end: s.end, lang: s.lang }));
  const language = detectLanguage(transcript);
  const ms = Date.now() - t0;
  void audio;
  void mime;
  emit({
    type: 'asr.done',
    at: new Date().toISOString(),
    text: transcript,
    language,
    spans,
    ms: input.kind === 'text' ? 0 : ms, // text input: ms 0 per §9.2
  });
  return { transcript, spans, language, ms };
}

/** Extraction stage: transcript → JobSpec + chip/resolve events. */
export async function extractStage(
  transcript: string,
  ctx: WorkspaceContext,
  input: RunInput,
  llmProvider: AIProvider,
  emit: Emit,
): Promise<{ result: ExtractResult; prematches: Prematch[] }> {
  const pre = prematch(transcript, ctx.catalogue, ctx.extraction_hints);
  const result = await extractJobSpec(transcript, {
    catalogue: ctx.catalogue,
    workspace_name: ctx.workspace_name,
    vertical_label: ctx.vertical_label,
    extraction_hints: ctx.extraction_hints,
    channel: input.channel,
    message_date: input.message_date,
    message_weekday: input.message_weekday,
    client_label: input.client_label,
  }, llmProvider);
  if (!result.ok) return { result, prematches: pre };

  const spec = result.spec;
  const at = new Date().toISOString();
  const lowField = (key: string): boolean => {
    const conf = spec.field_confidence[key];
    return conf === undefined ? false : conf < 0.7;
  };
  if (spec.show_dates.length > 0) {
    emit({ type: 'extract.chip', at, field: 'show_dates', label: spec.show_dates.join(', '), confidence: spec.field_confidence.show_dates ?? 0.9, low: lowField('show_dates') });
  }
  if (spec.venue) {
    emit({ type: 'extract.chip', at, field: 'venue', label: spec.venue.label, confidence: spec.field_confidence.venue ?? 0.9, low: lowField('venue') });
  }
  if (spec.pax !== null) {
    emit({ type: 'extract.chip', at, field: 'pax', label: `${spec.pax} pax`, confidence: spec.field_confidence.pax ?? 0.9, low: lowField('pax') });
  }
  // Stage 3 (§9.1): ALL chips pop in first…
  for (const line of spec.lines) {
    emit({ type: 'extract.chip', at, field: 'line', label: line.free_text, line_id: line.id, confidence: line.confidence, low: line.confidence < 0.6 });
  }
  // …then stage 4: one resolve arrow per line.
  for (const line of spec.lines) {
    const item = line.item_ref ? ctx.catalogue.items[line.item_ref] : undefined;
    emit({
      type: 'resolve.line',
      at,
      line_id: line.id,
      free_text: line.free_text,
      item_code: line.item_ref,
      item_name: item?.name ?? null,
      tier_label: null, // filled by the pricing stage (tier chosen by engine)
      confidence: line.confidence,
    });
  }
  return { result, prematches: pre };
}

/** Receipt streaming: price.line / price.unpriced / price.totals (§9.1 stage 5). */
export function streamReceipt(
  result: QuoteResult,
  ctx: WorkspaceContext,
  emit: Emit,
): void {
  const at = new Date().toISOString();
  for (const line of result.lines) {
    emit({ type: 'price.line', at, line });
  }
  for (const unpriced of result.unpriced) {
    emit({ type: 'price.unpriced', at, line: unpriced });
  }
  emit({ type: 'price.totals', at, totals: result.totals, margin: result.margin });
}

/** Capacity stage: emits capacity.result. */
export function capacityStage(
  spec: JobSpec,
  result: QuoteResult,
  ctx: WorkspaceContext,
  emit: Emit,
): void {
  const report = checkCapacity({
    result,
    catalogue: ctx.catalogue,
    inventory: ctx.inventory,
    allocations: ctx.allocations,
  });
  emit({ type: 'capacity.result', at: new Date().toISOString(), report });
  void spec;
}

/** Ambiguity stage: question or nothing (the run.ts decides draft vs question). */
export async function ambiguityStage(
  spec: JobSpec,
  ctx: WorkspaceContext,
  prematches: Prematch[],
  llmProvider: AIProvider,
  emit: Emit,
  questionId: string,
): Promise<{ blocking: boolean; question: PipelineEvent | null }> {
  const cfg = VerticalConfig.parse(ctx.config);
  const amb = findAmbiguities(spec, ctx.catalogue, cfg, prematches);
  const blockingAmb = amb.find((a) => a.blocking);
  if (!blockingAmb) return { blocking: false, question: null };

  const ownerLanguage = (cfg.pdf?.language === 'ms' ? 'ms' : 'mixed') as 'ms' | 'en' | 'mixed';
  const lineId = /^lines\[(\d+)\]/.exec(blockingAmb.field_path)?.[1];
  const q = await askQuestion(
    {
      workspace_name: ctx.workspace_name,
      owner_language: ownerLanguage,
      job_title: spec.title,
      show_dates_human: spec.show_dates.join(', ') || '(unknown)',
      pax_human: spec.pax === null ? '(unknown)' : `${spec.pax} pax`,
      code: blockingAmb.code,
      field_path: blockingAmb.field_path,
      evidence: lineId ? spec.lines[Number(lineId)]?.free_text ?? '' : '',
      options: blockingAmb.candidate_options.map((o) => ({ id: o.id, meaning: o.label })),
    },
    llmProvider,
  );
  const event: PipelineEvent = {
    type: 'question',
    at: new Date().toISOString(),
    question: {
      id: questionId,
      code: blockingAmb.code,
      question: q.question,
      options: q.options,
      ...(lineId ? { line_id: `l${Number(lineId) + 1}` } : {}),
    },
  };
  emit(event);
  return { blocking: true, question: event };
}

/** Price + capacity in one step (shared by new-job and change flows). */
export function priceAndCapacity(
  spec: JobSpec,
  ctx: WorkspaceContext,
  payments_sen: number[],
  emit: Emit,
): QuoteResult {
  const result = priceQuote({ spec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen });
  streamReceipt(result, ctx, emit);
  capacityStage(spec, result, ctx, emit);
  return result;
}
