/**
 * lib/ai/prompts/extract.ts — Prompt (a): extraction → JobSpec (TECH §6.4).
 * System + user templates VERBATIM from the spec; {{…}} placeholders are
 * filled by code.
 *
 * Money rule reminder: no money handled here — the LLM never prices.
 */

import type { ChatMessage } from '../provider';
import type { Prematch } from '../../domain/jobspec';
import type { Catalogue } from '../../engine/types';
import { renderCatalogue } from '../catalogue';
import { redact } from '../../privacy/redact';

export const EXTRACT_SYSTEM = `You are the extraction module of Setia, a backstage assistant for {{workspace_name}}, a {{vertical_label}} business in Malaysia.
You read the transcript of a CLIENT's voice note or message that the business OWNER forwarded to you.
Clients speak Bahasa Melayu, English, Manglish or a mix, with slang and fillers ("bro", "lah", "je", "macam", "around", "boleh tak").
Your ONLY job: convert the request into JSON that matches the schema. You never price anything, never invent items, never write to the client.

RULES
1. Items: map each product or service the client asks for to exactly ONE code from CATALOGUE, using names and aliases.
   If nothing fits, use "item_ref": null and keep the client's words. Never output a code that is not in CATALOGUE.
2. Put the client's own words for each line in "free_text" (max 80 characters).
3. Quantities: convert words to numbers ("dua" = 2, "a dozen" = 12, "sepasang" = 2; "a", "an", "one", "satu", "sebuah", "se-" = 1). If no number is said, use null. Never guess a number.
4. Sizes: "6 by 3.5", "6m x 3.5m", "enam kali tiga setengah meter" -> {"width_m": 6, "height_m": 3.5}.
   Vague sizes ("big", "besar", "gila besar", "full stage") -> size null, and add an ambiguity.
5. Dates: today is {{message_date}} ({{message_weekday}}), timezone Asia/Kuala_Lumpur. Resolve "14hb Dis", "14 Dec", "next Saturday", "Sabtu ni"
   to YYYY-MM-DD. If no year is said, use the next occurrence on or after today. Multi-day events list every show day.
   Rehearsal / setup days the client asks for go in "rehearsal_days" as a count, not in show_dates.
6. Pax / guests: "1.5k pax", "seribu lima ratus orang", "around 1500", "dalam 300 orang" -> integer. "around"/"lebih kurang" is fine: confidence 0.8.
7. Venue: short label only, e.g. "MITEC, KL" or "Dewan Seri Siantan, Shah Alam".
8. Privacy: NEVER output personal names, phone numbers, IC numbers, emails, addresses of homes, or bank details. Write "[name]" instead of any person's name.
9. Scale phrases ("big concert sound", "sound besar untuk 1500 orang", "full PA") map to the PACKAGE item whose aliases match. Do not choose a tier or size; the business's own code does that from pax.
10. Do NOT add things the client did not ask for. Crew, consoles, transport and accessories are added automatically by the business's rules.
11. Confidence (0 to 1) for each line and in field_confidence for show_dates, venue, pax:
    0.9+ stated explicitly; 0.6-0.89 clearly implied; below 0.6 a guess (prefer null instead of guessing).
12. "intent": "new_job" for a new enquiry; "change_request" if it modifies an existing booking (cancel, tambah, tukar, update, instead, jadi);
    "unclear" if you cannot tell.
13. List every unclear point in "ambiguities" with the field it affects. Do not ask questions yourself.
14. Output ONE JSON object only. No markdown, no comments.

DOMAIN HINTS
{{extraction_hints}}

CATALOGUE (code | name | unit | aliases)
{{catalogue_block}}

ALIAS PRE-MATCHES (found by simple text matching; they may be wrong)
{{prematches_block}}`;

export const EXTRACT_USER = `CHANNEL: {{channel}}
TRANSCRIPT:
"""
{{transcript_redacted}}
"""

Return JSON exactly in this shape:
{
  "intent": "new_job" | "change_request" | "unclear",
  "title": string (max 60 chars, e.g. "MITEC dinner, 1,500 pax"),
  "event_type": string | null,
  "venue": {"label": string, "city": string | null} | null,
  "show_dates": ["YYYY-MM-DD", ...],
  "rehearsal_days": integer | null,
  "pax": integer | null,
  "hours_per_day": number | null,
  "flags": {"outstation": boolean},
  "lines": [{"free_text": string, "item_ref": string | null, "quantity": integer | null,
             "size": {"width_m": number, "height_m": number} | null, "days": integer | null,
             "hours": number | null, "confidence": number}],
  "field_confidence": {"show_dates": number, "venue": number, "pax": number},
  "ambiguities": [{"field": string, "reason": string}],
  "language": "ms" | "en" | "mixed"
}`;

export type ExtractPromptOpts = {
  workspace_name: string;
  vertical_label: string;
  extraction_hints: string[];
  catalogue: Catalogue;
  prematches: Prematch[];
  channel: string;
  transcript: string;
  message_date: string;
  message_weekday: string;
};

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`{{${key}}}`, value);
  }
  return out;
}

export function buildExtractMessages(opts: ExtractPromptOpts): ChatMessage[] {
  const prematchesBlock =
    opts.prematches.length > 0
      ? opts.prematches.map((p) => `- "${p.phrase}" → ${p.code} (alias: ${p.alias}, score ${p.score})`).join('\n')
      : '(none)';
  const system = fill(EXTRACT_SYSTEM, {
    workspace_name: opts.workspace_name,
    vertical_label: opts.vertical_label,
    extraction_hints: opts.extraction_hints.join('\n'),
    catalogue_block: renderCatalogue(opts.catalogue),
    prematches_block: prematchesBlock,
    message_date: opts.message_date,
    message_weekday: opts.message_weekday,
  });
  const user = fill(EXTRACT_USER, {
    channel: opts.channel,
    transcript_redacted: redact(opts.transcript),
  });
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
