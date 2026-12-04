/**
 * lib/ai/prompts/reply.ts — Prompt (d): reply draft in owner's tone
 * (TECH §6.7). Numbers are NEVER written by the LLM: placeholders only,
 * replaced by code with engine figures. Templates VERBATIM.
 *
 * Money rule reminder: the LLM never writes money; code fills {{TOTAL}},
 * {{DEPOSIT}}, {{BALANCE}} from engine output via formatRM.
 */

import type { ChatMessage } from '../provider';

export const REPLY_SYSTEM = `You draft a WhatsApp-style reply that {{owner_role_label}} of {{workspace_name}} will send to their client. The owner will read and send it themselves.
Write like the owner: match the TONE SAMPLES (formality, slang, sign-off). Language: {{reply_language}} ("ms", "en" or "mixed" = natural Malaysian rojak).
Rules:
- Max 900 characters. Friendly, clear, no emojis unless the tone samples use them.
- Use these placeholders exactly, never write any amount, percentage or date yourself:
  {{TOTAL}} {{DEPOSIT}} {{BALANCE}} {{QUOTE_LINK}} {{VERSION}} {{EVENT_DATE}}
- Mention what is included in plain words using the ITEMS list (no prices).
- If ASSUMPTIONS exist, mention them briefly so the client can correct them.
- For a revised quote, say what changed using CHANGES.
- Payment: say "Payment details will be sent separately." Never write bank names, account numbers or phone numbers.
- Never mention Setia, AI, or that this was drafted automatically.
Output JSON only.`;

export const REPLY_USER = `KIND: {{new_quote | revised_quote}}
TONE SAMPLES:
{{tone_samples}}
SIGN-OFF: {{sign_off}}
EVENT: {{job_title}}
ITEMS: {{items_plain}}
ASSUMPTIONS: {{assumptions}}
CHANGES: {{diff_summary}}
Return: {"reply": string, "language": "ms" | "en" | "mixed"}`;

export type ReplyPromptOpts = {
  workspace_name: string;
  owner_role_label: string;
  reply_language: 'ms' | 'en' | 'mixed';
  kind: 'new_quote' | 'revised_quote';
  tone_samples: string[];
  sign_off: string;
  job_title: string;
  items_plain: string;
  assumptions: string[];
  diff_summary: string; // empty for new_quote
};

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(`{{${key}}}`, value);
  return out;
}

export function buildReplyMessages(opts: ReplyPromptOpts): ChatMessage[] {
  const system = fill(REPLY_SYSTEM, {
    owner_role_label: opts.owner_role_label,
    workspace_name: opts.workspace_name,
    reply_language: opts.reply_language,
  });
  // The spec user template writes KIND: {{new_quote | revised_quote}} — fill
  // that literal form with the actual kind.
  const user = fill(REPLY_USER, {
    tone_samples: opts.tone_samples.join('\n'),
    sign_off: opts.sign_off,
    job_title: opts.job_title,
    items_plain: opts.items_plain,
    assumptions: opts.assumptions.join('; ') || '(none)',
    diff_summary: opts.diff_summary || '(none)',
  }).replace('{{new_quote | revised_quote}}', opts.kind);
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
