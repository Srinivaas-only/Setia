/**
 * lib/ai/extract.ts — ExtractionOutput schema + mapping to JobSpec
 * (TECH §6.4). The LLM output is Zod-gated; semantic checks correct in
 * code (never by re-asking the LLM).
 *
 * Money rule reminder: no money handled here — the LLM never prices.
 */

import { z } from 'zod';
import type { ChatMessage, CompleteOpts, AIProvider } from './provider';
import { completeJSON } from './json';
import { buildExtractMessages, type ExtractPromptOpts } from './prompts/extract';
import { prematch } from './catalogue';
import { JobSpec, type LineRequest } from '../domain/jobspec';
import { detectLanguage } from './lang-words';

/** Over-long text from the model is clipped — never a reason to lose a note. */
const clipped = (max: number) => z.string().transform((s) => s.slice(0, max));

export const ExtractionOutput = z.object({
  intent: z.enum(['new_job', 'change_request', 'unclear']),
  title: clipped(60),
  event_type: clipped(40).nullable(),
  venue: z
    .object({ label: z.string().min(1).transform((s) => s.slice(0, 80)), city: clipped(40).nullable() })
    .nullable(),
  show_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  rehearsal_days: z.number().int().positive().nullable(),
  pax: z.number().int().positive().nullable(),
  hours_per_day: z.number().positive().nullable(),
  flags: z.object({ outstation: z.boolean() }).passthrough(),
  lines: z.array(
    z.object({
      free_text: clipped(80),
      item_ref: z.string().nullable(),
      quantity: z.number().int().positive().nullable(),
      size: z
        .object({ width_m: z.number().positive(), height_m: z.number().positive() })
        .nullable(),
      days: z.number().int().positive().nullable(),
      hours: z.number().positive().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  field_confidence: z
    .object({ show_dates: z.number().min(0).max(1), venue: z.number().min(0).max(1), pax: z.number().min(0).max(1) })
    .partial(),
  ambiguities: z.array(z.object({ field: z.string(), reason: z.string() })).default([]),
  language: z.enum(['ms', 'en', 'mixed']),
});
export type ExtractionOutput = z.infer<typeof ExtractionOutput>;

export type ExtractResult =
  | {
      ok: true;
      spec: z.infer<typeof JobSpec>;
      intent: ExtractionOutput['intent'];
      ambiguities: { field: string; reason: string }[];
    }
  | { ok: false; error: 'EXTRACTION_FAILED'; detail: string };

export type ExtractEnv = {
  catalogue: ExtractPromptOpts['catalogue'];
  workspace_name: string;
  vertical_label: string;
  extraction_hints: string[];
  channel: string;
  message_date: string;
  message_weekday: string;
  client_label: string | null;
};

/**
 * Run the extraction prompt against a provider and map to JobSpec.
 * `today` is the message date (YYYY-MM-DD) for date resolution.
 */
export async function extractJobSpec(
  transcript: string,
  env: ExtractEnv,
  provider: AIProvider,
  opts?: Partial<CompleteOpts>,
): Promise<ExtractResult> {
  const prematches = prematch(transcript, env.catalogue, env.extraction_hints);
  const messages: ChatMessage[] = buildExtractMessages({
    workspace_name: env.workspace_name,
    vertical_label: env.vertical_label,
    extraction_hints: env.extraction_hints,
    catalogue: env.catalogue,
    prematches,
    channel: env.channel,
    transcript,
    message_date: env.message_date,
    message_weekday: env.message_weekday,
  });

  const res = await completeJSON(
    ExtractionOutput,
    messages,
    { purpose: 'extract', ...opts },
    provider,
    (data) => semanticFix(data, env.catalogue, prematches),
  );
  if (!res.ok) {
    return { ok: false, error: 'EXTRACTION_FAILED', detail: `${res.error}: ${res.detail}` };
  }
  const out = res.data;
  const spec = toJobSpec(out, env, transcript);
  return { ok: true, spec, intent: out.intent, ambiguities: out.ambiguities };
}

/** Semantic corrections in code (TECH §6.2 step 5): drop unknown item_refs,
 * lower confidence on prematch mismatches. */
function semanticFix(
  data: ExtractionOutput,
  catalogue: ExtractPromptOpts['catalogue'],
  prematches: { phrase: string; code: string; score: number }[],
): ExtractionOutput {
  const codes = new Set(Object.keys(catalogue.items));
  const lines = data.lines.map((line) => {
    if (line.item_ref !== null && !codes.has(line.item_ref)) {
      // UNKNOWN_ITEM: set null; the deterministic ambiguity detector asks.
      return { ...line, item_ref: null, confidence: Math.min(line.confidence, 0.55) };
    }
    // prematch says code X with score 1.0 for THIS LINE's phrase but the
    // LLM chose Y → keep the LLM choice, lower confidence to 0.55 (asks)
    // — TECH §6.4 confidence handling. The match must be against the
    // line's own text: a 1.0 prematch elsewhere in the transcript must
    // NOT demote unrelated lines.
    const normText = line.free_text.toLowerCase().replace(/\s+/g, ' ').trim();
    const strongForLine = prematches.find(
      (p) =>
        p.score === 1.0 &&
        line.item_ref !== p.code &&
        normText.length > 0 &&
        (p.phrase.toLowerCase().includes(normText) || normText.includes(p.phrase.toLowerCase())),
    );
    if (strongForLine) {
      return { ...line, confidence: Math.min(line.confidence, 0.55) };
    }
    return line;
  });
  return { ...data, lines };
}

/** Map ExtractionOutput → JobSpec (TECH §6.4 mapping rules).
 * Unknown item_refs are corrected to null here too (defense in depth for
 * direct toJobSpec callers). */
export function toJobSpec(
  out: ExtractionOutput,
  env: ExtractEnv,
  _transcript: string,
): z.infer<typeof JobSpec> {
  const codes = new Set(Object.keys(env.catalogue.items));
  // some models echo the whole note back as one unresolved "line" — that is not a request
  const opening = _transcript.trim().slice(0, 60).toLowerCase();
  const echoed = (l: ExtractionOutput['lines'][number]): boolean =>
    l.item_ref === null && l.quantity === null && opening.length === 60 && l.free_text.toLowerCase().startsWith(opening);
  const wanted = out.lines.some((l) => !echoed(l)) ? out.lines.filter((l) => !echoed(l)) : out.lines;
  const lines: LineRequest[] = wanted.map((line, i) => ({
    id: `l${i + 1}`,
    item_ref: line.item_ref !== null && !codes.has(line.item_ref) ? null : line.item_ref,
    free_text: line.free_text,
    quantity: line.quantity,
    size: line.size,
    preset_id: null,
    days: line.days,
    hours: line.hours,
    pax: null,
    notes: null,
    confidence: line.confidence,
    origin: 'extracted',
  }));
  const language = out.language ?? detectLanguage(_transcript);
  return JobSpec.parse({
    schema_version: 1,
    title: out.title,
    event_type: out.event_type,
    venue: out.venue,
    show_dates: out.show_dates,
    rehearsal_dates: [],
    pax: out.pax,
    hours_per_day: out.hours_per_day,
    flags: out.flags,
    client_label: env.client_label,
    lines,
    language,
    field_confidence: out.field_confidence,
    assumptions: [],
    next_line_seq: lines.length + 1,
  });
}
