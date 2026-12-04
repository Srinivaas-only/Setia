/**
 * lib/ai/reply.ts — reply draft generation + validation + placeholder
 * filling (TECH §6.7). The LLM NEVER writes numbers: placeholders only.
 * Validation rejects any reply containing money/percent/phone/IC/account
 * digits or the word "Setia". Fallback: fixed bilingual template.
 *
 * Money rule: placeholders are filled HERE from engine output via
 * formatRM — integer sen → "RM47,900.00" strings.
 */

import { z } from 'zod';
import type { AIProvider, ChatMessage, CompleteOpts } from './provider';
import { completeJSON } from './json';
import { buildReplyMessages, type ReplyPromptOpts } from './prompts/reply';
import { formatRM } from '../engine/money';

export const ReplyOutput = z.object({
  reply: z.string().max(900),
  language: z.enum(['ms', 'en', 'mixed']),
});
export type ReplyOutput = z.infer<typeof ReplyOutput>;

/** Regexes that reject a draft (TECH §6.7). */
const REJECT_PATTERNS: RegExp[] = [
  /RM\s?\d/i,                       // money written by the LLM
  /\d+(\.\d+)?\s?%/,                // percentage
  /\b01\d[- ]?\d{7,8}\b/,           // MY phone
  /\b\d{6}-\d{2}-\d{4}\b/,          // IC number
  /\b\d{10,16}\b/,                  // bank-account-like run
  /\bSetia\b/,                      // never mention the product
];

/** Required placeholders (TECH §6.7). */
const REQUIRED_PLACEHOLDERS = ['{{TOTAL}}', '{{QUOTE_LINK}}'] as const;

export function validateReplyDraft(reply: string): boolean {
  for (const ph of REQUIRED_PLACEHOLDERS) {
    if (!reply.includes(ph)) return false;
  }
  for (const re of REJECT_PATTERNS) {
    if (re.test(reply)) return false;
  }
  return true;
}

/** Fixed bilingual fallback template (TECH §6.7). */
export const FALLBACK_REPLY_EN =
  'Hi! Quote {{VERSION}} for {{EVENT_DATE}} is ready. Total {{TOTAL}} (deposit {{DEPOSIT}}, balance {{BALANCE}}). What is included: {{ITEMS}}. Payment details will be sent separately. {{QUOTE_LINK}}';

export const FALLBACK_REPLY_MS =
  'Salam! Sebut harga {{VERSION}} untuk {{EVENT_DATE}} dah siap. Jumlah {{TOTAL}} (deposit {{DEPOSIT}}, baki {{BALANCE}}). Termasuk: {{ITEMS}}. Butiran bayaran akan dihantar berasingan. {{QUOTE_LINK}}';

/** Values used to fill the placeholders — all from engine output. */
export type ReplyFillValues = {
  total_sen: number;
  deposit_sen: number;
  balance_sen: number;
  version: number; // 1, 2, …
  event_date_human: string; // "14 Dec 2026 (Mon)"
  quote_link: string; // {APP_URL}/q/{token}
  items_plain: string; // no prices
};

export function fillReplyPlaceholders(template: string, v: ReplyFillValues): string {
  return template
    .replaceAll('{{TOTAL}}', formatRM(v.total_sen))
    .replaceAll('{{DEPOSIT}}', formatRM(v.deposit_sen))
    .replaceAll('{{BALANCE}}', formatRM(v.balance_sen))
    .replaceAll('{{VERSION}}', `v${v.version}`)
    .replaceAll('{{EVENT_DATE}}', v.event_date_human)
    .replaceAll('{{QUOTE_LINK}}', v.quote_link)
    .replaceAll('{{ITEMS}}', v.items_plain);
}

export type Replied = {
  draft: string; // template WITH placeholders (ready to store/validate)
  language: 'ms' | 'en' | 'mixed';
  fallbackUsed: boolean;
};

/** Full reply flow with fallback (draft keeps placeholders). */
export async function draftReply(
  opts: ReplyPromptOpts,
  provider: AIProvider,
  completeOpts?: Partial<CompleteOpts>,
): Promise<Replied> {
  const messages: ChatMessage[] = buildReplyMessages(opts);
  const res = await completeJSON(ReplyOutput, messages, { purpose: 'reply', temperature: 0.4, ...completeOpts }, provider);
  const fallback = (): Replied => ({
    draft: opts.reply_language === 'ms' ? FALLBACK_REPLY_MS : FALLBACK_REPLY_EN,
    language: opts.reply_language,
    fallbackUsed: true,
  });
  if (!res.ok) return fallback();
  if (!validateReplyDraft(res.data.reply)) return fallback();
  return { draft: res.data.reply, language: res.data.language, fallbackUsed: false };
}
