/**
 * lib/ai/prompts/question.ts — Prompt (c): clarifying question (TECH §6.6).
 * Code decides WHAT to ask and WHICH options exist; the LLM only phrases it
 * naturally in the owner's language. Templates VERBATIM.
 *
 * Money rule reminder: no money handled here.
 */

import type { ChatMessage } from '../provider';

export const QUESTION_SYSTEM = `You write ONE short clarifying question for the OWNER of {{workspace_name}} (not for the client).
The owner reads it on a phone between jobs. Language: {{owner_language}} ("ms" = Bahasa Melayu, "en" = English, "mixed" = natural Malaysian rojak).
Rules: max 140 characters; one question only; refer to the client's own words in quotes when helpful; no greetings; no emojis.
You are given OPTIONS with ids. Write a short label (max 40 characters) for each option id you are given, in the same language.
You may NOT add, remove or reorder options. Output JSON only.`;

export const QUESTION_USER = `CONTEXT: {{job_title}}, {{show_dates_human}}, {{pax_human}}
AMBIGUITY: {{code}} on {{field_path}}
CLIENT WORDS: "{{evidence}}"
OPTIONS:
{{options_block}}
Return: {"question": string, "options": [{"id": string, "label": string}]}`;

export type QuestionPromptOpts = {
  workspace_name: string;
  owner_language: 'ms' | 'en' | 'mixed';
  job_title: string;
  show_dates_human: string;
  pax_human: string;
  code: string;
  field_path: string;
  evidence: string;
  options: { id: string; meaning: string }[];
};

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(`{{${key}}}`, value);
  return out;
}

export function buildQuestionMessages(opts: QuestionPromptOpts): ChatMessage[] {
  const optionsBlock = opts.options.map((o) => `- id: ${o.id} | meaning: ${o.meaning}`).join('\n');
  const system = fill(QUESTION_SYSTEM, {
    workspace_name: opts.workspace_name,
    owner_language: opts.owner_language,
  });
  const user = fill(QUESTION_USER, {
    job_title: opts.job_title,
    show_dates_human: opts.show_dates_human,
    pax_human: opts.pax_human,
    code: opts.code,
    field_path: opts.field_path,
    evidence: opts.evidence,
    options_block: optionsBlock,
  });
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
