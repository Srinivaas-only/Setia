/**
 * lib/pipeline/answer.ts — question answers → re-price → next question or
 * new version (TECH §7.4, B38).
 *
 * An answer is either an option_id (carrying ops from the ambiguity's
 * candidate_options) or free text (parsed by the change prompt with the
 * question as context). After applying, the run re-prices; if further
 * blocking ambiguities remain, the NEXT question is asked (max
 * max_questions_per_run per run); otherwise the new version is created.
 *
 * Money rule: only the engine computes.
 */

import type { AIProvider } from '@/lib/ai/provider';
import { findAmbiguities } from '@/lib/engine/ambiguities';
import { VerticalConfig } from '@/lib/domain/vertical-config';
import { applyOps } from '@/lib/engine/apply-ops';
import { priceQuote } from '@/lib/engine/pricing';
import { prematch } from '@/lib/ai/catalogue';
import { askQuestion } from '@/lib/ai/question';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { ChangeOp } from '@/lib/domain/ops';
import type { QuoteResult, Catalogue, RuleSet } from '@/lib/engine/types';
import type { Emit, QuestionDTO } from './emitter';
import type { WorkspaceContext } from './stages';

export type OpenQuestion = {
  id: string;
  /** e.g. lines[l2].item_ref — limits what a typed answer may change */
  field_path?: string;
  code: string;
  question: string;
  options: { id: string; label: string; ops: ChangeOp[] }[]; // ops attached per option
  line_id?: string;
};

export type AnswerResult =
  | {
      ok: true;
      spec: JobSpec;
      priced: QuoteResult;
      nextQuestion: QuestionDTO | null; // null → create the version
    }
  | { ok: false; error: 'ANSWER_FAILED'; detail: string };

/** Apply an option answer: run its ops on the spec. */
export function applyOptionAnswer(spec: JobSpec, q: OpenQuestion, optionId: string, catalogue: Catalogue, rules: RuleSet): JobSpec | null {
  const option = q.options.find((o) => o.id === optionId);
  if (!option) return null;
  const { spec: next } = applyOps(spec, option.ops, catalogue, rules);
  return next;
}

/** Free-text answer: parsed by the change prompt (§6.5) with the question as context. */
export async function applyFreeTextAnswer(
  spec: JobSpec,
  q: OpenQuestion,
  freeText: string,
  ctx: WorkspaceContext,
  provider: AIProvider,
): Promise<JobSpec | null> {
  // Context-wrapped change request: the question + the free text as the transcript
  const contextual = `${q.question}\n(Client answered: ${freeText})`;
  const { extractChange } = await import('@/lib/ai/change');
  const res = await extractChange(contextual, {
    workspace_name: ctx.workspace_name,
    vertical_label: ctx.vertical_label,
    catalogue: ctx.catalogue,
    job: spec,
    message_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()),
    message_weekday: new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'long' }).format(new Date()),
  }, provider);
  if (!res.ok) return null;
  const focus = /^lines\[(\w+)\]/.exec(q.field_path ?? '')?.[1];
  let ops = res.ops;
  if (focus) {
    const touches = (o: (typeof ops)[number]) => 'target' in o && 'line_id' in o.target && o.target.line_id === focus;
    const replacement = ops.filter((o) => o.op === 'add_line').slice(0, 1);
    ops = ops.filter(touches);
    // "it's the big screen" → the unknown line becomes that item
    if (ops.length === 0 && replacement.length === 1) ops = [{ op: 'remove_line', target: { line_id: focus }, evidence: freeText.slice(0, 160), confidence: 1 }, ...replacement];
  }
  if (ops.length === 0) return null;
  const { spec: next } = applyOps(spec, ops, ctx.catalogue, ctx.rules);
  return next;
}

/** Full answer flow: apply → re-price → next question or version-ready. */
export async function answerFlow(
  spec: JobSpec,
  question: OpenQuestion,
  answer: { option_id?: string; free_text?: string },
  ctx: WorkspaceContext,
  provider: AIProvider,
  payments_sen: number[],
  questionsAskedThisRun: number,
  emit: Emit,
  nextQuestionId: () => string,
): Promise<AnswerResult> {
  // exactly one of option_id / free_text (route validates)
  let nextSpec: JobSpec | null = null;
  if (answer.option_id !== undefined) {
    nextSpec = applyOptionAnswer(spec, question, answer.option_id, ctx.catalogue, ctx.rules);
    if (!nextSpec) return { ok: false, error: 'ANSWER_FAILED', detail: 'unknown option_id' };
  } else if (answer.free_text !== undefined) {
    nextSpec = await applyFreeTextAnswer(spec, question, answer.free_text, ctx, provider);
    if (!nextSpec) return { ok: false, error: 'ANSWER_FAILED', detail: 'could not parse free-text answer' };
  } else {
    return { ok: false, error: 'ANSWER_FAILED', detail: 'exactly one of option_id / free_text required' };
  }

  // re-price
  const priced = priceQuote({ spec: nextSpec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen });
  emit({ type: 'price.totals', at: new Date().toISOString(), totals: priced.totals, margin: priced.margin });

  // next ambiguity?
  const cfg = VerticalConfig.parse(ctx.config);
  const pre = prematch('', ctx.catalogue, ctx.extraction_hints); // no transcript at answer time
  const ambiguities = findAmbiguities(nextSpec, ctx.catalogue, cfg, pre);
  const blocking = ambiguities.find((a) => a.blocking);
  const maxQuestions = cfg.thresholds.max_questions_per_run ?? 3;

  if (blocking && questionsAskedThisRun + 1 < maxQuestions) {
    const q = await askQuestion(
      {
        workspace_name: ctx.workspace_name,
        owner_language: cfg.pdf?.language === 'ms' ? 'ms' : 'mixed',
        job_title: nextSpec.title,
        show_dates_human: nextSpec.show_dates.join(', ') || '(unknown)',
        pax_human: nextSpec.pax === null ? '(unknown)' : `${nextSpec.pax} pax`,
        code: blocking.code,
        field_path: blocking.field_path,
        evidence: '',
        options: blocking.candidate_options.map((o) => ({ id: o.id, meaning: o.label })),
      },
      provider,
    );
    const dto: QuestionDTO = {
      id: nextQuestionId(),
      code: blocking.code,
      question: q.question,
      options: q.options.map((o, i) => ({
        id: o.id,
        label: o.label,
        ops: blocking.candidate_options[i]?.ops ?? [],
      })),
      ...(blocking.field_path.startsWith('lines[') ? { line_id: `l${Number(/^lines\[(\d+)\]/.exec(blocking.field_path)?.[1]) + 1}` } : {}),
    };
    emit({ type: 'question', at: new Date().toISOString(), question: dto });
    return { ok: true, spec: nextSpec, priced, nextQuestion: dto };
  }

  return { ok: true, spec: nextSpec, priced, nextQuestion: null };
}
