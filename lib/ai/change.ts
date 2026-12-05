/**
 * lib/ai/change.ts — change-request extraction + post-validation (TECH §6.5).
 *
 * Post-validation IN CODE (never by re-asking the LLM):
 *  - unknown line_id → try matching by item_ref → else reject the op
 *    (UNKNOWN_TARGET; the pipeline turns it into an ITEM_AMBIGUOUS question
 *    with current lines as options);
 *  - add_line with an item_ref already present → rewritten as update_line
 *    with quantity = existing + new;
 *  - ops with confidence < 0.6 are HELD (returned separately; the pipeline
 *    asks "Did the client mean …?" Yes/No carrying the op).
 *
 * Money rule reminder: no money handled here.
 */

import { z } from 'zod';
import type { ChatMessage, CompleteOpts, AIProvider } from './provider';
import { completeJSON } from './json';
import { buildChangeMessages, type ChangePromptOpts } from './prompts/change';
import { ChangeOp } from '../domain/ops';
import type { JobSpec } from '../domain/jobspec';

const RawOp = z.object({
  op: z.string(),
  evidence: z.string().default('').transform((s) => s.slice(0, 120)),
  confidence: z.number().min(0).max(1).default(1),
  target: z.record(z.string(), z.unknown()).optional(),
  set: z.record(z.string(), z.unknown()).optional(),
  line: z.record(z.string(), z.unknown()).optional(),
  dates: z.array(z.string()).nullable().optional(),
  count: z.number().int().optional(),
  pax: z.number().int().optional(),
  hours: z.number().optional(),
  venue: z.object({ label: z.string(), city: z.string().nullable() }).optional(),
  flag: z.string().optional(),
  value: z.boolean().optional(),
  text: z.string().optional(),
  amount_rm: z.number().nonnegative().optional(),
  percent: z.number().nonnegative().max(100).optional(),
});

export const ChangeOutput = z.object({
  ops: z.array(RawOp),
  ambiguities: z.array(z.object({ field: z.string(), reason: z.string() })).default([]),
  summary_en: z.string().transform((s) => s.slice(0, 120)),
  summary_ms: z.string().transform((s) => s.slice(0, 120)),
});
export type ChangeOutput = z.infer<typeof ChangeOutput>;

export type ChangeResult =
  | {
      ok: true;
      ops: z.infer<typeof ChangeOp>[];
      held: z.infer<typeof RawOp>[]; // confidence < 0.6 — pipeline asks Yes/No
      ambiguities: { field: string; reason: string }[];
      summary_en: string;
      summary_ms: string;
    }
  | { ok: false; error: 'CHANGE_FAILED'; detail: string };

/** Convert one raw op to a typed ChangeOp (target shape per §4.2). */
function toChangeOp(raw: z.infer<typeof RawOp>, job: JobSpec): z.infer<typeof ChangeOp> | null {
  const targetByLineId = (lineId: string): { line_id: string } => ({ line_id: lineId });
  const t = (raw.target ?? {}) as Record<string, unknown>;

  switch (raw.op) {
    case 'add_line': {
      const line = (raw.line ?? {}) as Record<string, unknown>;
      return {
        op: 'add_line',
        evidence: raw.evidence,
        confidence: raw.confidence,
        line: {
          free_text: typeof line.free_text === 'string' ? line.free_text.slice(0, 120) : '',
          item_ref: typeof line.item_ref === 'string' ? line.item_ref : null,
          quantity: typeof line.quantity === 'number' ? line.quantity : null,
          size: (line.size as { width_m: number; height_m: number } | undefined) ?? null,
          days: typeof line.days === 'number' ? line.days : null,
          hours: typeof line.hours === 'number' ? line.hours : null,
          pax: typeof line.pax === 'number' ? line.pax : null,
          notes: typeof line.notes === 'string' ? line.notes.slice(0, 200) : null,
          confidence: raw.confidence,
          preset_id: (line.preset_id as string | null | undefined) ?? null,
        },
      };
    }
    case 'remove_line': {
      if (typeof t.line_id === 'string') return { op: 'remove_line', evidence: raw.evidence, confidence: raw.confidence, target: targetByLineId(t.line_id) };
      if (typeof t.item_ref === 'string') {
        return { op: 'remove_line', evidence: raw.evidence, confidence: raw.confidence, target: { item_ref: t.item_ref } };
      }
      return null;
    }
    case 'update_line': {
      const set = (raw.set ?? {}) as Record<string, unknown>;
      const typedSet: Record<string, unknown> = {};
      for (const key of ['quantity', 'size', 'days', 'hours', 'pax', 'item_ref']) {
        if (key in set) typedSet[key] = set[key];
      }
      if (typeof t.line_id === 'string') {
        return { op: 'update_line', evidence: raw.evidence, confidence: raw.confidence, target: { line_id: t.line_id }, set: typedSet as { quantity?: number } };
      }
      if (typeof t.item_ref === 'string') {
        return { op: 'update_line', evidence: raw.evidence, confidence: raw.confidence, target: { item_ref: t.item_ref }, set: typedSet as { quantity?: number } };
      }
      return null;
    }
    case 'set_show_dates':
      return { op: 'set_show_dates', evidence: raw.evidence, confidence: raw.confidence, dates: raw.dates ?? [] };
    case 'set_rehearsal':
      return { op: 'set_rehearsal', evidence: raw.evidence, confidence: raw.confidence, count: raw.count ?? 0, dates: (raw.dates as string[] | undefined) ?? null };
    case 'set_pax':
      return { op: 'set_pax', evidence: raw.evidence, confidence: raw.confidence, pax: raw.pax ?? 0 };
    case 'set_venue':
      if (!raw.venue) return null;
      return { op: 'set_venue', evidence: raw.evidence, confidence: raw.confidence, venue: { label: raw.venue.label, city: raw.venue.city } };
    case 'set_hours_per_day':
      return { op: 'set_hours_per_day', evidence: raw.evidence, confidence: raw.confidence, hours: raw.hours ?? 0 };
    case 'set_flag':
      if (!raw.flag) return null;
      return { op: 'set_flag', evidence: raw.evidence, confidence: raw.confidence, flag: raw.flag, value: raw.value ?? true };
    case 'set_discount': {
      // the client's own figure, converted to sen once here; 0 / nothing = remove the discount
      if (raw.percent && raw.percent > 0) return { op: 'set_discount', evidence: raw.evidence, confidence: raw.confidence, discount: { kind: 'percent', bps: Math.round(raw.percent * 100) } };
      if (raw.amount_rm && raw.amount_rm > 0) return { op: 'set_discount', evidence: raw.evidence, confidence: raw.confidence, discount: { kind: 'amount', amount_sen: Math.round(raw.amount_rm * 100) } };
      return { op: 'set_discount', evidence: raw.evidence, confidence: raw.confidence, discount: null };
    }
    case 'note':
      if (typeof raw.text !== 'string') return null;
      return { op: 'note', evidence: raw.evidence, confidence: raw.confidence, text: raw.text };
    default:
      void job;
      return null;
  }
}

/**
 * Post-validate raw ops against the current job (TECH §6.5):
 *  - resolve unknown line_id via item_ref;
 *  - add_line with existing item_ref → update_line (existing + new);
 *  - confidence < 0.6 → held (question), not applied.
 */
export function postValidate(
  rawOps: z.infer<typeof RawOp>[],
  job: JobSpec,
): { ops: z.infer<typeof ChangeOp>[]; held: z.infer<typeof RawOp>[] } {
  const ops: z.infer<typeof ChangeOp>[] = [];
  const held: z.infer<typeof RawOp>[] = [];

  for (const raw of rawOps) {
    if (raw.confidence < 0.6) {
      held.push(raw);
      continue;
    }

    // Unknown line_id → try matching by item_ref (TECH §6.5)
    let fixed = raw;
    const t = (raw.target ?? {}) as Record<string, unknown>;
    if (typeof t.line_id === 'string' && !job.lines.some((l) => l.id === t.line_id)) {
      // resolve by item_ref if the target also carries one
      if (typeof t.item_ref === 'string' && job.lines.some((l) => l.item_ref === t.item_ref)) {
        fixed = { ...raw, target: { ...t, line_id: job.lines.find((l) => l.item_ref === t.item_ref)!.id } };
      } else if (typeof t.line_id === 'string') {
        // completely unknown target → hold as question (UNKNOWN_TARGET)
        held.push(raw);
        continue;
      }
    }

    // add_line with an item_ref already present → update_line with
    // quantity = existing + new (TECH §6.5)
    if (fixed.op === 'add_line') {
      const line = (fixed.line ?? {}) as Record<string, unknown>;
      const existing = typeof line.item_ref === 'string'
        ? job.lines.find((l) => l.item_ref === line.item_ref)
        : undefined;
      if (existing && typeof line.quantity === 'number') {
        const rewritten: z.infer<typeof RawOp> = {
          ...fixed,
          op: 'update_line',
          target: { line_id: existing.id },
          set: { quantity: (existing.quantity ?? 0) + line.quantity },
        };
        const converted = toChangeOp(rewritten, job);
        if (converted) ops.push(converted);
        continue;
      }
    }

    const converted = toChangeOp(fixed, job);
    if (converted) ops.push(converted);
    // null conversions (malformed op) are dropped silently — the summary
    // still tells the owner what was understood.
  }
  return { ops, held };
}

/** Options for extractChange (everything but the transcript). */
export type ChangeEnv = Omit<ChangePromptOpts, 'transcript'>;

/** Full change flow: prompt (b) → ChangeOp[] with post-validation. */
export async function extractChange(
  transcript: string,
  env: ChangeEnv,
  provider: AIProvider,
  completeOpts?: Partial<CompleteOpts>,
): Promise<ChangeResult> {
  const messages: ChatMessage[] = buildChangeMessages({ ...env, transcript });
  const res = await completeJSON(ChangeOutput, messages, { purpose: 'change', ...completeOpts }, provider);
  if (!res.ok) {
    return { ok: false, error: 'CHANGE_FAILED', detail: `${res.error}: ${res.detail}` };
  }
  const { ops, held } = postValidate(res.data.ops, env.job);
  return {
    ok: true,
    ops,
    held,
    ambiguities: res.data.ambiguities,
    summary_en: res.data.summary_en,
    summary_ms: res.data.summary_ms,
  };
}
