/**
 * lib/ai/ratecard-import.ts — CSV rate-card import (TECH §6.8, B32).
 *
 * CSV is parsed deterministically (papaparse) with header aliases:
 *   code|kod, name|item|nama, rate|price|harga, unit|unit_type,
 *   cost|kos, category|kategori, aliases, tier_*
 * RM strings → sen via parseRM ("RM1,234.50" === 123450).
 *
 * The importer produces a RateCard proposal (items/tiers/companions/
 * inventory/rules rows); the caller (import-tsl.ts or the review screen)
 * writes it to the DB. Nothing is written until confirmed.
 *
 * Money rule: RM strings are converted to integer sen ONCE here.
 */

import Papa from 'papaparse';
import { z } from 'zod';
import type { Catalogue, RuleSet } from '../engine/types';
import type { AIProvider } from './provider';
import { completeJSON } from './json';
import { buildRatecardImportMessages } from './prompts/ratecard-import';

/** "RM1,234.50" → 123450; "1,234.50" → 123450; "9.50" → 950; "" → null. */
export function parseRM(s: string | undefined | null): number | null {
  if (s === undefined || s === null) return null;
  const t = String(s).trim().replace(/^RM/i, '').replace(/\s/g, '').replace(/,/g, '');
  if (t === '' || t === '-') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Boolean CSV field: "true"/"1"/"yes" → true; anything else false. */
export function parseBool(s: string | undefined): boolean {
  const t = (s ?? '').trim().toLowerCase();
  return t === 'true' || t === '1' || t === 'yes' || t === 'y';
}

const HEADER_ALIASES: Record<string, string> = {
  code: 'code', kod: 'code',
  name: 'name', item: 'name', nama: 'name',
  rate: 'rate', price: 'rate', harga: 'rate',
  unit: 'unit_type', unit_type: 'unit_type',
  cost: 'cost', kos: 'cost',
  category: 'category', kategori: 'category',
  aliases: 'aliases',
  is_package: 'is_package',
  tier_basis: 'tier_basis',
  rehearsal_applicable: 'rehearsal_applicable',
  ot_eligible: 'ot_eligible',
  presets: 'presets',
  sort_order: 'sort_order',
  tier_label: 'tier_label',
  min: 'min', max: 'max',
  companion_code: 'companion_code',
  mode: 'mode', qty: 'qty', ratio: 'ratio',
  unit_label: 'unit_label',
  quantity_owned: 'quantity_owned',
  subrent_cost: 'subrent_cost',
  subrent_label: 'subrent_label',
  tight_threshold_bps: 'tight_threshold_bps',
  inventory_code: 'inventory_code',
  basis: 'basis',
  qty_per: 'qty_per',
  kind: 'kind',
  params_json: 'params_json',
};

/** Normalise a CSV row's headers to canonical names via aliases. */
export function normaliseRow(row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = HEADER_ALIASES[k.trim().toLowerCase()] ?? k.trim().toLowerCase();
    out[key] = v;
  }
  return out;
}

export type ImportedRow = Record<string, string>;
export type ImportCsvs = {
  items: ImportedRow[];
  tiers: ImportedRow[];
  companions: ImportedRow[];
  inventory: ImportedRow[];
  inventoryLinks?: ImportedRow[];
  rules: ImportedRow[];
};

/** Parse one CSV text → alias-normalised row objects. */
export function parseCsv(text: string): ImportedRow[] {
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  return (res.data ?? []).map(normaliseRow);
}

/** Build a Catalogue + RuleSet from imported CSVs (engine-compatible). */
export function buildCatalogueFromCsvs(csvs: ImportCsvs): { catalogue: Catalogue; rules: RuleSet; inventory: Catalogue['items'][string]['inventory'] extends never ? never : { code: string; name: string; unit_label: string; quantity_owned: number; subrent_cost_sen: number | null; subrent_label: string | null; tight_threshold_bps: number }[] } {
  // inventory rows keyed by code
  const inventory = csvs.inventory.map((r) => ({
    code: r.code!.trim(),
    name: r.name?.trim() ?? r.code!.trim(),
    unit_label: r.unit_label?.trim() ?? 'pcs',
    quantity_owned: Number(r.quantity_owned ?? '0') || 0,
    subrent_cost_sen: parseRM(r.subrent_cost),
    subrent_label: r.subrent_label?.trim() ? r.subrent_label.trim() : null,
    tight_threshold_bps: Number(r.tight_threshold_bps ?? '1000') || 1000,
  }));
  const invByCode = new Map(inventory.map((i) => [i.code, i]));

  // links (from inventory-links.csv or embedded in inventory rows)
  const links = new Map<string, { inventory_code: string; basis: 'quantity' | 'pax' | 'fixed'; qty_per: number }[]>();
  const addLink = (itemCode: string, invCode: string, basis: string, qtyPer: string): void => {
    const list = links.get(itemCode) ?? [];
    const b = basis === 'pax' ? 'pax' : basis === 'fixed' ? 'fixed' : 'quantity';
    list.push({ inventory_code: invCode, basis: b, qty_per: Number(qtyPer || '1') || 1 });
    links.set(itemCode, list);
  };
  for (const r of csvs.inventoryLinks ?? []) {
    if (r.item_code && r.inventory_code) addLink(r.item_code.trim(), r.inventory_code.trim(), r.basis ?? 'quantity', r.qty_per ?? '1');
  }

  // tiers keyed by item code
  const tiersByCode = new Map<string, { label: string; min: number; max: number | null; rate_sen: number; cost_sen: number | null }[]>();
  for (const r of csvs.tiers) {
    const code = r.code?.trim();
    if (!code) continue;
    const list = tiersByCode.get(code) ?? [];
    const maxRaw = r.max?.trim();
    list.push({
      label: r.tier_label?.trim() ?? String(list.length + 1),
      min: Number(r.min ?? '0') || 0,
      max: maxRaw && maxRaw !== '' && maxRaw.toLowerCase() !== 'null' ? Number(maxRaw) : null,
      rate_sen: parseRM(r.rate) ?? 0,
      cost_sen: parseRM(r.cost),
    });
    tiersByCode.set(code, list);
  }

  // companions keyed by item code
  const companionsByCode = new Map<string, { code: string; mode: 'per_job' | 'per_unit' | 'per_pax'; qty?: number; ratio?: number }[]>();
  for (const r of csvs.companions) {
    const code = r.code?.trim();
    if (!code || !r.companion_code) continue;
    const list = companionsByCode.get(code) ?? [];
    const mode = (r.mode?.trim() as 'per_job' | 'per_unit' | 'per_pax') ?? 'per_job';
    const entry: { code: string; mode: 'per_job' | 'per_unit' | 'per_pax'; qty?: number; ratio?: number } = {
      code: r.companion_code.trim(),
      mode: ['per_job', 'per_unit', 'per_pax'].includes(mode) ? mode : 'per_job',
    };
    if (r.qty) entry.qty = Number(r.qty) || 1;
    if (r.ratio) entry.ratio = Number(r.ratio) || 1;
    list.push(entry);
    companionsByCode.set(code, list);
  }

  // items
  const items: Catalogue['items'] = {};
  let sortOrder = 0;
  const categoryOrder: Record<string, number> = {};
  const categoryLabels: Record<string, string> = {};
  const gearCategories: string[] = [];
  const crewCategories: string[] = [];

  for (const r of csvs.items) {
    const code = r.code?.trim();
    if (!code) continue;
    sortOrder += 1;
    const category = r.category?.trim() ?? 'general';
    if (!(category in categoryOrder)) {
      categoryOrder[category] = Object.keys(categoryOrder).length + 1;
      categoryLabels[category] = category.charAt(0).toUpperCase() + category.slice(1);
    }
    const unitType = (r.unit_type?.trim() ?? 'per_unit') as Catalogue['items'][string]['unit_type'];
    const presetsRaw = r.presets?.trim();
    let presets: { id: string; label: string; size?: { width_m: number; height_m: number } }[] = [];
    if (presetsRaw && presetsRaw.startsWith('[')) {
      try {
        presets = JSON.parse(presetsRaw) as typeof presets;
      } catch {
        presets = [];
      }
    }
    const tierBasis = (r.tier_basis?.trim() || (tiersByCode.get(code) ? 'quantity' : '')) as Catalogue['items'][string]['tier_basis'];
    items[code] = {
      code,
      name: r.name?.trim() ?? code,
      category,
      unit_type: ['per_day', 'per_unit', 'per_pax', 'flat', 'per_hour'].includes(unitType) ? unitType : 'per_unit',
      unit_label: r.unit_label?.trim() ?? 'unit',
      rate_sen: parseRM(r.rate) ?? 0,
      cost_sen: parseRM(r.cost),
      tier_basis: tierBasis || null,
      tiers: (tiersByCode.get(code) ?? []).sort((a, b) => a.min - b.min),
      aliases: (r.aliases ?? '').split(';').map((a) => a.trim()).filter(Boolean),
      is_package: parseBool(r.is_package),
      presets,
      companions: companionsByCode.get(code) ?? [],
      rehearsal_applicable: r.rehearsal_applicable === undefined ? true : parseBool(r.rehearsal_applicable),
      ot_eligible: parseBool(r.ot_eligible),
      sort_order: Number(r.sort_order) || sortOrder,
      inventory: links.get(code) ?? [],
    };
  }

  // category classification: 'crew' keyword categories are crew lists
  for (const cat of Object.keys(categoryOrder)) {
    if (cat === 'crew' || cat === 'service') crewCategories.push(cat);
    else gearCategories.push(cat);
  }

  // rules
  const rules: { kind: string; params: Record<string, unknown> }[] = csvs.rules
    .filter((r) => r.kind?.trim())
    .map((r) => {
      let params: Record<string, unknown> = {};
      const raw = r.params_json?.trim();
      if (raw) {
        try {
          params = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          params = {};
        }
      }
      return { kind: r.kind!.trim(), params };
    });
  const find = (kind: string) => rules.find((r) => r.kind === kind);

  const ruleSet: RuleSet = {
    tax: (find('tax')?.params ?? null) as RuleSet['tax'],
    deposit: (find('deposit')?.params ?? null) as RuleSet['deposit'],
    multiDay: (find('multi_day_discount')?.params ?? null) as RuleSet['multiDay'],
    rehearsal: (find('rehearsal_day')?.params ?? null) as RuleSet['rehearsal'],
    minimum: (find('minimum_charge')?.params ?? null) as RuleSet['minimum'],
    surcharges: rules.filter((r) => r.kind === 'surcharge').map((r) => r.params) as RuleSet['surcharges'],
    margin: (find('margin_guardrail')?.params ?? null) as RuleSet['margin'],
    overtime: (find('overtime')?.params ?? null) as RuleSet['overtime'],
  };

  return {
    catalogue: { items, categoryOrder, categoryLabels, gearCategories, crewCategories },
    rules: ruleSet,
    inventory,
  };
}

/** Serialise an engine catalogue back to CSV texts (for the round-trip test
 * and for exporting Demo AV data). */
export function catalogueToCsvs(catalogue: Catalogue, rules: RuleSet, inventory: { code: string; name: string; unit_label: string; quantity_owned: number; subrent_cost_sen: number | null; subrent_label: string | null; tight_threshold_bps: number }[]):
  Record<'items' | 'tiers' | 'companions' | 'inventory' | 'rules' | 'inventory-links', string> {
  const esc = (v: string): string => (v.includes(',') || v.includes('"') ? `"${v.replaceAll('"', '""')}"` : v);
  const rmStr = (sen: number | null): string => (sen === null ? '' : (sen / 100).toFixed(2));

  const itemsLines = ['code,name,category,unit_type,unit_label,rate,cost,aliases,is_package,tier_basis,rehearsal_applicable,ot_eligible,presets,sort_order'];
  const tiersLines = ['code,tier_label,min,max,rate,cost'];
  const companionsLines = ['code,companion_code,mode,qty,ratio'];
  const linksLines = ['item_code,inventory_code,basis,qty_per'];

  for (const item of Object.values(catalogue.items).sort((a, b) => a.sort_order - b.sort_order)) {
    itemsLines.push([
      item.code, esc(item.name), item.category, item.unit_type, item.unit_label,
      rmStr(item.rate_sen), rmStr(item.cost_sen),
      esc(item.aliases.join('; ')),
      String(item.is_package), item.tier_basis ?? '', String(item.rehearsal_applicable), String(item.ot_eligible),
      item.presets.length > 0 ? esc(JSON.stringify(item.presets)) : '',
      String(item.sort_order),
    ].join(','));
    for (const t of item.tiers) {
      tiersLines.push([item.code, t.label, String(t.min), t.max === null ? '' : String(t.max), rmStr(t.rate_sen), rmStr(t.cost_sen)].join(','));
    }
    for (const c of item.companions) {
      companionsLines.push([item.code, c.code, c.mode, c.qty === undefined ? '' : String(c.qty), c.ratio === undefined ? '' : String(c.ratio)].join(','));
    }
    for (const l of item.inventory) {
      linksLines.push([item.code, l.inventory_code, l.basis, String(l.qty_per)].join(','));
    }
  }

  const inventoryLines = ['code,name,unit_label,quantity_owned,subrent_cost,subrent_label,tight_threshold_bps'];
  for (const i of inventory) {
    inventoryLines.push([i.code, esc(i.name), i.unit_label, String(i.quantity_owned), rmStr(i.subrent_cost_sen), i.subrent_label ? esc(i.subrent_label) : '', String(i.tight_threshold_bps)].join(','));
  }

  const rulesLines = ['kind,name,params_json'];
  const ruleRow = (kind: string, name: string, params: unknown): void => {
    if (params === null || params === undefined) return;
    rulesLines.push([kind, esc(name), esc(JSON.stringify(params))].join(','));
  };
  ruleRow('tax', 'SST (per category)', rules.tax);
  ruleRow('deposit', 'Deposit', rules.deposit);
  ruleRow('multi_day_discount', 'Multi-day discount', rules.multiDay);
  ruleRow('rehearsal_day', 'Rehearsal', rules.rehearsal);
  ruleRow('minimum_charge', 'Minimum charge', rules.minimum);
  for (const s of rules.surcharges) ruleRow('surcharge', 'Surcharge', s);
  ruleRow('margin_guardrail', 'Margin floor', rules.margin);
  ruleRow('overtime', 'Overtime', rules.overtime);

  return {
    items: itemsLines.join('\n') + '\n',
    tiers: tiersLines.join('\n') + '\n',
    companions: companionsLines.join('\n') + '\n',
    inventory: inventoryLines.join('\n') + '\n',
    rules: rulesLines.join('\n') + '\n',
    'inventory-links': linksLines.join('\n') + '\n',
  };
}

// ---------------------------------------------------------------------------
// ImportProposal (TECH §7.11, B78): single-file CSV or photo/text →
// proposed items/inventory/rules for human review before anything is live.

export type ImportProposalItem = {
  temp_id: string;
  code: string;
  name: string;
  category: string;
  unit_type: string;
  unit_label: string;
  rate_sen: number;
  cost_sen: null;
  tiers: { label: string; min: number; max: number | null; rate_sen: number }[];
  aliases: string[];
  needs_review: boolean;
  source_text: string;
};

export type ImportProposal = {
  items: ImportProposalItem[];
  inventory: { temp_id: string; code: string; name: string; quantity_owned: number }[];
  rules_guess: { kind: string; text: string }[];
  warnings: string[];
};

/**
 * Build an ImportProposal from a SINGLE rate-card CSV (one row per item —
 * the typical owner export: name, rate, maybe cost/category/unit).
 * Header aliases are normalised by parseCsv; `parseRM` handles "1,250.00"
 * and "RM 1,250". Rows missing a rate or a name are flagged needs_review
 * — nothing is silently dropped. (Multi-file buildCatalogueFromCsvs stays
 * the engine-accurate path for the demo/TSL templates.)
 */
export function buildImportProposalFromCsv(text: string): ImportProposal {
  const rows = parseCsv(text);
  const warnings: string[] = [];
  const items: ImportProposalItem[] = [];
  const seenCodes = new Map<string, number>();

  rows.forEach((r, i) => {
    const name = (r.name ?? r.item ?? r.description ?? '').trim();
    const code = (r.code ?? r.item_code ?? '').trim() || `NEW-${String(i + 1).padStart(3, '0')}`;
    const rateStr = r.rate ?? r.price ?? r.unit_rate ?? r.amount;
    const rate_sen = parseRM(rateStr);
    const category = (r.category ?? '').trim() || 'equipment';
    const unitLabel = (r.unit ?? r.unit_label ?? '').trim() || 'pcs';
    const aliases = (r.aliases ?? r.alias ?? '').split(/[;|]/).map((a) => a.trim()).filter(Boolean);

    const dupes = seenCodes.get(code) ?? 0;
    seenCodes.set(code, dupes + 1);

    const needsReview =
      name === '' ||
      rate_sen === null ||
      dupes > 0 ||
      (rate_sen !== null && rate_sen <= 0);

    if (name === '') warnings.push(`Row ${i + 2}: missing name — needs review.`);
    if (rate_sen === null) warnings.push(`Row ${i + 2}: rate "${rateStr ?? ''}" could not be parsed — needs review.`);
    if (dupes > 0) warnings.push(`Row ${i + 2}: duplicate code ${code}.`);

    items.push({
      temp_id: `t${i + 1}`,
      code: dupes > 0 ? `${code}-${dupes + 1}` : code,
      name: name || '(unnamed)',
      category,
      unit_type: (r.unit_type ?? '').trim() || 'per_day',
      unit_label: unitLabel,
      rate_sen: rate_sen ?? 0,
      cost_sen: null, // never guessed from CSV — the owner fills cost in review
      tiers: [], // single-file exports rarely carry tiers; review can add
      aliases,
      needs_review: needsReview,
      source_text: [name, rateStr, category, unitLabel].filter(Boolean).join(' · '),
    });
  });

  if (items.length === 0) warnings.push('No data rows found — check the header row.');

  return { items, inventory: [], rules_guess: [], warnings };
}

// ---------------------------------------------------------------------------
// Photo / pasted-text import (TECH §6.8, B79): ilmu-vision-v1.3 extracts
// the price list; CODE converts RM → sen, assigns codes, and marks every
// item needs_review (nothing live until the owner confirms).

const VisionItem = z.object({
  name: z.string().min(1).max(120),
  category_guess: z.string().max(40).optional(),
  unit_type: z.enum(['per_day', 'per_unit', 'per_pax', 'flat', 'per_hour']).optional(),
  unit_label: z.string().max(20).optional(),
  price_rm: z.string().max(40).optional(),
  tiers: z.array(z.object({
    label: z.string().max(12),
    min: z.number().int().min(0).optional(),
    max: z.number().int().min(0).nullable().optional(),
    price_rm: z.string().max(40).optional(),
  })).max(10).default([]),
  aliases_guess: z.array(z.string().max(60)).max(20).default([]),
  needs_review: z.boolean().optional(),
  source_text: z.string().max(200).optional(),
});

const VisionOutput = z.object({
  items: z.array(VisionItem).max(500).default([]),
  inventory: z.array(z.object({ name: z.string().min(1).max(120), quantity: z.number().int().min(0) })).max(200).default([]),
  rules_guess: z.array(z.object({ kind: z.string().max(40), text: z.string().max(200) })).max(20).default([]),
});

/** slugify(name).toUpperCase().slice(0,20), unique per import (TECH §6.8). */
export function itemCodeFromName(name: string, taken: Set<string>): string {
  const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
  let code = slug || 'ITEM';
  let n = 2;
  while (taken.has(code)) {
    code = `${slug.slice(0, 18)}-${n}`;
    n += 1;
  }
  taken.add(code);
  return code;
}

/**
 * Extract a price list from a PHOTO (image bytes) via the vision model, or
 * from pasted text via the LLM. Every item is needs_review; RM strings are
 * converted to sen by code (parseRM), never by the model.
 */
export async function extractRatecardFromImage(
  image: { bytes: Uint8Array; mime: string },
  provider: AIProvider,
): Promise<ImportProposal | { error: 'VISION_FAILED'; detail: string }> {
  if (!provider.capabilities.vision) {
    return { error: 'VISION_FAILED', detail: 'provider has no vision capability' };
  }
  const messages = buildRatecardImportMessages();
  const visionFn = provider.completeVision;
  if (!visionFn) {
    return { error: 'VISION_FAILED', detail: 'provider has no vision endpoint' };
  }
  const res = await visionFn(messages, image, { purpose: 'ratecard_import', temperature: 0 });
  const passthrough: AIProvider = {
    name: 'vision-passthrough',
    capabilities: { asr: false, vision: false, jsonMode: false, acceptsAudio: [] },
    transcribe: async () => { throw new Error('unused'); },
    complete: async () => ({ text: res.text }),
  };
  const out = await completeJSON(VisionOutput, [{ role: 'user', content: res.text }], { purpose: 'ratecard_import', temperature: 0 }, passthrough);
  if (!out.ok) {
    return { error: 'VISION_FAILED', detail: 'model output failed validation' };
  }

  const taken = new Set<string>();
  const items: ImportProposalItem[] = out.data.items.map((it) => {
    const rate_sen = parseRM(it.price_rm);
    return {
      temp_id: `t${taken.size + 1}`,
      code: itemCodeFromName(it.name, taken),
      name: it.name,
      category: it.category_guess || 'equipment',
      unit_type: it.unit_type ?? 'per_unit',
      unit_label: it.unit_label ?? 'unit',
      rate_sen: rate_sen ?? 0,
      cost_sen: null,
      tiers: it.tiers
        .filter((t) => parseRM(t.price_rm) !== null)
        .map((t) => ({ label: t.label, min: t.min ?? 0, max: t.max ?? null, rate_sen: parseRM(t.price_rm) ?? 0 })),
      aliases: it.aliases_guess,
      needs_review: true, // EVERY vision row needs review (§6.8)
      source_text: it.source_text ?? it.name,
    };
  });

  const warnings: string[] = [];
  for (const it of items) {
    if (it.rate_sen === 0) warnings.push(`"${it.name}": price missing or unparsable — needs review.`);
  }

  return {
    items,
    inventory: out.data.inventory.map((inv, i) => ({ temp_id: `i${i + 1}`, code: itemCodeFromName(inv.name, taken), name: inv.name, quantity_owned: inv.quantity })),
    rules_guess: out.data.rules_guess.map((r) => ({ kind: r.kind, text: r.text })),
    warnings,
  };
}
