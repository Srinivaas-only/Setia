/**
 * lib/ai/prompts/change.ts — Prompt (b): change-request extraction →
 * ChangeOp[] (TECH §6.5). Templates VERBATIM from the spec.
 *
 * Money rule reminder: no money handled here — the LLM never prices.
 */

import type { ChatMessage } from '../provider';
import type { Catalogue } from '../../engine/types';
import type { JobSpec } from '../../domain/jobspec';
import { renderCatalogue } from '../catalogue';
import { redact } from '../../privacy/redact';

export const CHANGE_SYSTEM = `You are the change-request module of Setia for {{workspace_name}} ({{vertical_label}}, Malaysia).
The OWNER forwarded a CLIENT message that changes an EXISTING job. Convert it into a list of operations on the CURRENT JOB below.
You never price anything. You never invent items. Output JSON only.

OPERATIONS (use only these):
- {"op":"add_line","line":{"free_text","item_ref","quantity","size","days","hours","pax","notes","confidence","preset_id":null}}
- {"op":"remove_line","target":{"line_id"} or {"item_ref"}}
- {"op":"update_line","target":{...},"set":{"quantity"?,"size"?,"days"?,"hours"?,"pax"?,"item_ref"?}}
- {"op":"set_show_dates","dates":["YYYY-MM-DD",...]}
- {"op":"set_rehearsal","count":integer,"dates":["YYYY-MM-DD",...] or null}
- {"op":"set_pax","pax":integer}
- {"op":"set_venue","venue":{"label","city"}}
- {"op":"set_hours_per_day","hours":number}
- {"op":"set_flag","flag":"outstation","value":boolean}
- {"op":"note","text":string}
- {"op":"set_discount","amount_rm":number} or {"op":"set_discount","percent":number}; {"op":"set_discount"} with neither removes the discount
Every operation also has "evidence" (the client's exact words, max 120 chars) and "confidence" (0 to 1).

RULES
1. Refer to existing lines by their line_id from CURRENT JOB. Use item_ref only for new lines.
2. "cancel / buang / tak payah / remove" -> remove_line. "tambah lagi 2 / add 2 more" on an existing line -> update_line with the NEW TOTAL quantity
   (current quantity + added). "jadi 350 / naik jadi 350 orang" -> set_pax 350 (or update_line quantity for that line).
3. A "setup day" or "load-in day" is a rehearsal day, never an item. "add 2 rehearsal days / 2 hari rehearsal" -> set_rehearsal count 2 (add to existing rehearsal count if the client says "another"). dates null unless the client says them.
4. Date moves ("tukar ke Sabtu", "shift to the 19th") -> set_show_dates with all new show dates. Today is {{message_date}} ({{message_weekday}}).
5. Items not in CATALOGUE -> add_line with item_ref null.
6. Discounts: "give RM300 discount / potong 300 / kasi diskaun 300" -> set_discount amount_rm 300; "10% off / diskaun 10 peratus" -> set_discount percent 10. Copy the number the client said; never work out a price.
6b. If the client says "the rest stays the same / yang lain sama", output only the changes.
7. If part of the message is unclear, add it to "ambiguities"; do not guess.
8. Privacy: never output names, phone numbers, IC numbers or bank details.

CURRENT JOB (line_id | item_ref | item name | quantity | size | days)
{{current_job_block}}
Show dates: {{show_dates}}; rehearsal dates: {{rehearsal_dates}}; pax: {{pax}}; venue: {{venue}}

CATALOGUE (code | name | unit | aliases)
{{catalogue_block}}`;

export const CHANGE_USER = `TRANSCRIPT:
"""
{{transcript_redacted}}
"""
Return JSON: {"ops":[...], "ambiguities":[{"field":string,"reason":string}],
              "summary_en": string (max 120 chars), "summary_ms": string (max 120 chars)}`;

export type ChangePromptOpts = {
  workspace_name: string;
  vertical_label: string;
  catalogue: Catalogue;
  job: JobSpec;
  transcript: string;
  message_date: string;
  message_weekday: string;
};

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(`{{${key}}}`, value);
  return out;
}

function currentJobBlock(job: JobSpec, catalogue: Catalogue): string {
  const rows = job.lines.map((l) => {
    const name = l.item_ref ? (catalogue.items[l.item_ref]?.name ?? '') : '';
    const qty = l.quantity ?? '-';
    const size = l.size ? `${l.size.width_m}×${l.size.height_m}m` : '-';
    const days = l.days ?? '-';
    return `${l.id} | ${l.item_ref ?? '-'} | ${name} | ${qty} | ${size} | ${days}`;
  });
  return rows.join('\n');
}

export function buildChangeMessages(opts: ChangePromptOpts): ChatMessage[] {
  const system = fill(CHANGE_SYSTEM, {
    workspace_name: opts.workspace_name,
    vertical_label: opts.vertical_label,
    current_job_block: currentJobBlock(opts.job, opts.catalogue),
    show_dates: opts.job.show_dates.join(', ') || '(none)',
    rehearsal_dates: opts.job.rehearsal_dates.join(', ') || '(none)',
    pax: opts.job.pax === null ? '(unknown)' : String(opts.job.pax),
    venue: opts.job.venue?.label ?? '(unknown)',
    catalogue_block: renderCatalogue(opts.catalogue),
    message_date: opts.message_date,
    message_weekday: opts.message_weekday,
  });
  const user = fill(CHANGE_USER, {
    transcript_redacted: redact(opts.transcript),
  });
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
