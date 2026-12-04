/**
 * lib/ai/question.ts — question generation + validation (TECH §6.6).
 * Code decides what to ask and the options; the LLM phrases it. Validation:
 * option ids must equal the given ids in order (2–4), labels ≤ 40 chars,
 * question ≤ 140 chars and ends with `?`. Fallback templates (no LLM) per
 * ambiguity code, EN/BM.
 *
 * Money rule reminder: no money handled here.
 */

import { z } from 'zod';
import type { AIProvider, ChatMessage, CompleteOpts } from './provider';
import { completeJSON } from './json';
import { buildQuestionMessages, type QuestionPromptOpts } from './prompts/question';

export const QuestionOutput = z.object({
  question: z.string().max(140),
  options: z.array(z.object({ id: z.string(), label: z.string().max(40) })).min(2).max(4),
});
export type QuestionOutput = z.infer<typeof QuestionOutput>;

export type Questioned = {
  question: string;
  options: { id: string; label: string }[];
  fallbackUsed: boolean;
};

/** Fallback templates per ambiguity code (TECH §6.6) — no LLM. */
export const FALLBACK_QUESTIONS: Record<string, { en: string; ms: string }> = {
  MISSING_SIZE: { en: 'Big LED screen — which size did they mean?', ms: 'Skrin LED besar — saiz yang mana?' },
  MISSING_PAX: { en: 'How many pax for {{title}}?', ms: 'Berapa pax untuk {{title}}?' },
  MISSING_QUANTITY: { en: 'How many of "{{evidence}}" did they mean?', ms: 'Berapa banyak "{{evidence}}" yang dimaksudkan?' },
  MISSING_DATES: { en: 'When is the event?', ms: 'Bila tarikh majlis?' },
  ITEM_AMBIGUOUS: { en: 'Which item did they mean?', ms: 'Item yang mana satu?' },
  UNKNOWN_ITEM: { en: 'This item is not in the rate card — add it manually?', ms: 'Item tiada dalam rate card — tambah manual?' },
};

function fallbackQuestion(opts: QuestionPromptOpts): string {
  const tpl = FALLBACK_QUESTIONS[opts.code] ?? { en: 'Which did they mean?', ms: 'Yang mana satu?' };
  const text = opts.owner_language === 'ms' ? tpl.ms : tpl.en;
  return text.replaceAll('{{title}}', opts.job_title).replaceAll('{{evidence}}', opts.evidence);
}

/** Validate: ids in order, 2–4 options, ≤140 chars, ends with '?'. */
export function validateQuestion(
  out: QuestionOutput,
  givenIds: string[],
): QuestionOutput | null {
  const ids = out.options.map((o) => o.id);
  if (ids.join('|') !== givenIds.join('|')) return null;
  if (out.options.length < 2 || out.options.length > 4) return null;
  if (out.options.some((o) => o.label.length > 40)) return null;
  if (out.question.length > 140) return null;
  if (!out.question.endsWith('?')) return null;
  return out;
}

/** Full question flow with fallback. */
export async function askQuestion(
  opts: QuestionPromptOpts,
  provider: AIProvider,
  completeOpts?: Partial<CompleteOpts>,
): Promise<Questioned> {
  const messages: ChatMessage[] = buildQuestionMessages(opts);
  const res = await completeJSON(QuestionOutput, messages, { purpose: 'question', temperature: 0, ...completeOpts }, provider);
  const fallback = (): Questioned => ({
    question: fallbackQuestion(opts),
    options: opts.options.map((o) => ({ id: o.id, label: o.meaning.slice(0, 40) })),
    fallbackUsed: true,
  });
  if (!res.ok) return fallback();
  const validated = validateQuestion(res.data, opts.options.map((o) => o.id));
  if (!validated) return fallback();
  return { question: validated.question, options: validated.options, fallbackUsed: false };
}
