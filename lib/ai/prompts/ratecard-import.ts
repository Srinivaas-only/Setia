/**
 * lib/ai/prompts/ratecard-import.ts — Photo/pasted-text price-list
 * extraction prompt (TECH §6.8, B79). System prompt VERBATIM from the
 * spec. The LLM copies numbers exactly as printed; code converts RM →
 * sen and assigns codes — the model never invents prices.
 */

import type { ChatMessage } from '../provider';

export const RATECARD_IMPORT_SYSTEM = `Extract a price list into JSON items. Do not invent prices. Copy numbers exactly as written. unit_type must be one of per_day, per_unit, per_pax, flat, per_hour; if unsure use per_unit and set needs_review true. Prices in RM as strings exactly as printed.`;

export const RATECARD_IMPORT_SCHEMA_HINT = `Output { "items": [{ "name": string, "category_guess": string, "unit_type": string, "unit_label": string, "price_rm": string, "tiers": [{ "label": string, "min": number, "max": number|null, "price_rm": string }], "aliases_guess": string[], "needs_review": boolean, "source_text": string }], "inventory": [{ "name": string, "quantity": number }], "rules_guess": [{ "kind": string, "text": string }] }`;

export function buildRatecardImportMessages(): ChatMessage[] {
  return [
    { role: 'system', content: `${RATECARD_IMPORT_SYSTEM}\n\n${RATECARD_IMPORT_SCHEMA_HINT}` },
    { role: 'user', content: 'Extract the price list from the attached image.' },
  ];
}
