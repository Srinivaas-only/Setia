/**
 * lib/pipeline/change.ts — change flow + decideKind routing (TECH §6.5, B38).
 *
 * Change flow: transcript → extractChange (prompt b) → applyOps on the
 * current JobSpec → re-price → diff vs last approved → v{n+1} + draft.ready.
 * The `ops` event carries the validated ops + rejected ones; the `diff`
 * event carries from_version/to_version.
 *
 * decideKind routing (§6.5): Telegram reply-to a Setia job message → change;
 * web "Add change" → change; otherwise extraction runs first; if
 * intent === 'change_request' → JOB_TARGET_UNCLEAR question (3 most recent
 * open jobs + "New job") unless exactly one job was touched in the last 48 h.
 *
 * Money rule: only the engine computes; ops carry no money.
 */

import { z } from 'zod';
import type { AIProvider } from '@/lib/ai/provider';
import { extractChange, type ChangeResult } from '@/lib/ai/change';
import { applyOps } from '@/lib/engine/apply-ops';
import { diffQuotes, type QuoteDiff } from '@/lib/engine/diff';
import type { Catalogue, RuleSet, QuoteResult } from '@/lib/engine/types';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { ChangeOp } from '@/lib/domain/ops';
import { priceQuote } from '@/lib/engine/pricing';
import type { Emit } from './emitter';
import type { WorkspaceContext } from './stages';

export type ChangeEnv = {
  workspace_name: string;
  vertical_label: string;
  catalogue: Catalogue;
  job: JobSpec;
  message_date: string;
  message_weekday: string;
};

export type ChangeFlowResult = {
  ok: true;
  spec: JobSpec; // v2 spec after applyOps
  applied: ChangeOp[];
  rejected: { op: ChangeOp; reason: string }[];
  held: unknown[];
  summary_en: string;
  summary_ms: string;
  diff: QuoteDiff | null;
};

/** Run the change flow over a current job (§9.3 change branch). */
export async function changeFlow(
  transcript: string,
  env: ChangeEnv,
  ctx: WorkspaceContext,
  provider: AIProvider,
  emit: Emit,
  opts: {
    payments_sen: number[];
    lastApproved: QuoteResult | null;
    fromVersion: number;
    createQuoteVersion?: (spec: JobSpec) => Promise<{ id: string; version: number }> | { id: string; version: number };
  },
): Promise<ChangeFlowResult | { ok: false; error: 'CHANGE_FAILED'; detail: string }> {
  const res: ChangeResult = await extractChange(transcript, {
    workspace_name: env.workspace_name,
    vertical_label: env.vertical_label,
    catalogue: env.catalogue,
    job: env.job,
    message_date: env.message_date,
    message_weekday: env.message_weekday,
  }, provider);
  if (!res.ok) {
    return { ok: false, error: 'CHANGE_FAILED', detail: res.detail };
  }

  const { spec: v2Spec, rejected } = applyOps(env.job, res.ops, env.catalogue, ctx.rules);
  emit({
    type: 'ops',
    at: new Date().toISOString(),
    ops: res.ops,
    rejected,
    summary: res.summary_en,
  });

  const priced = priceQuote({ spec: v2Spec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen: opts.payments_sen });

  let diff: QuoteDiff | null = null;
  if (opts.lastApproved) {
    diff = diffQuotes(opts.lastApproved, priced);
    emit({
      type: 'diff',
      at: new Date().toISOString(),
      diff,
      from_version: opts.fromVersion,
      to_version: opts.fromVersion + 1,
    });
  }

  const version = opts.createQuoteVersion
    ? await opts.createQuoteVersion(v2Spec)
    : { id: 'test-version', version: opts.fromVersion + 1 };
  emit({
    type: 'draft.ready',
    at: new Date().toISOString(),
    quote_version_id: version.id,
    version: version.version,
    can_approve: priced.can_approve,
  });

  return {
    ok: true,
    spec: v2Spec,
    applied: res.ops,
    rejected,
    held: res.held,
    summary_en: res.summary_en,
    summary_ms: res.summary_ms,
    diff,
  };
}

// ---------------------------------------------------------------------------
// Routing (§6.5)

export const Intent = z.enum(['new_job', 'change_request', 'unclear']);

export type RouteDecision =
  | { kind: 'change'; jobSpec: JobSpec }
  | { kind: 'new_job' }
  | { kind: 'ask_target'; candidates: { id: string; title: string }[] };

/**
 * decideKind per §6.5: forced channel wins; otherwise intent decides; a
 * change intent with exactly one recently-touched job routes there directly;
 * multiple → ask (3 most recent open jobs + New job).
 */
export function decideKind(input: {
  forced?: 'new' | 'change';
  intent?: z.infer<typeof Intent>;
  currentJob: JobSpec | null;
  recentJobs: { id: string; title: string; touched_at: string }[]; // open jobs, newest first
  now: string; // ISO
}): RouteDecision {
  if (input.forced === 'change' && input.currentJob) return { kind: 'change', jobSpec: input.currentJob };
  if (input.forced === 'new') return { kind: 'new_job' };

  if (input.intent === 'change_request') {
    const cutoff = Date.parse(input.now) - 48 * 3600 * 1000;
    const recent = input.recentJobs.filter((j) => Date.parse(j.touched_at) >= cutoff);
    if (recent.length === 1) {
      // exactly one job touched in 48 h → route there (the caller loads its spec)
      return input.currentJob && input.currentJob.title === recent[0]!.title
        ? { kind: 'change', jobSpec: input.currentJob }
        : { kind: 'ask_target', candidates: recent.slice(0, 3).map((j) => ({ id: j.id, title: j.title })) };
    }
    const candidates = [
      ...recent.slice(0, 3).map((j) => ({ id: j.id, title: j.title })),
    ];
    return candidates.length > 0
      ? { kind: 'ask_target', candidates }
      : { kind: 'new_job' };
  }
  return { kind: 'new_job' };
}
