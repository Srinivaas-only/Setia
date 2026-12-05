/**
 * pricing.ts — priceQuote orchestrator (TECH §5.3, steps 1–18 in exact order).
 *
 * B16 scope: steps 1–6 (normalise, resolve, derive quantity, companions,
 * tiers, line gross), 11 (subtotal), 16 (ordering), 17 (gear/crew lists),
 * 18 (margin + can_approve). Rule steps 7–10 and 12–15 are delegated to
 * rules.ts (B17/B18) — applyLineRules() and computeTotals().
 *
 * Pure, synchronous, deterministic. Integer sen.
 */

import { ENGINE_VERSION } from './version';
import type {
  Catalogue,
  CatalogueItem,
  QuoteLine,
  QuoteResult,
  ResolvedLine,
  RuleSet,
  UnpricedLine,
  Warning,
} from './types';
import type { JobSpec } from '../domain/jobspec';
import { expandCompanions } from './companions';
import { selectTier } from './tiers';
import { applyLineRules } from './rules';
import { computeTotals } from './rules';
import { explainLineFor as explainLine } from './explain';
import { evaluateMargin } from './margin';

export function priceQuote(input: {
  spec: JobSpec;
  catalogue: Catalogue;
  rules: RuleSet;
  payments_sen: number[];
}): QuoteResult {
  const { spec, catalogue, rules, payments_sen } = input;
  const warnings: Warning[] = [];

  // ---- Step 1: normalise dates ----
  const show_dates = [...spec.show_dates].sort();
  const show_days = Math.max(1, show_dates.length);
  if (show_dates.length === 0) {
    warnings.push({
      code: 'MISSING_SHOW_DATES',
      severity: 'block',
      message: 'No show date given.',
      message_ms: 'Tiada tarikh show diberikan.',
    });
  }
  const rehearsal_dates = [...spec.rehearsal_dates].sort();
  const rehearsal_days = rehearsal_dates.length;

  // ---- Steps 2–3: resolve requested lines, derive quantities ----
  const unpriced: UnpricedLine[] = [];
  const requested: ResolvedLine[] = [];

  for (const line of spec.lines) {
    if (line.item_ref === null || !catalogue.items[line.item_ref]) {
      unpriced.push({
        spec_line_id: line.id,
        free_text: line.free_text,
        item_ref: line.item_ref,
        reason: 'UNKNOWN_ITEM',
      });
      continue;
    }
    const item = catalogue.items[line.item_ref]!;

    // Derive quantity per §5.3 step 3
    let quantity: number;
    let size = line.size;
    let pax: number | null = null;

    if (item.unit_label === 'sqm') {
      if (size) {
        quantity = Math.ceil(round2(size.width_m * size.height_m));
      } else if (line.preset_id) {
        const preset = item.presets.find((p) => p.id === line.preset_id);
        if (preset?.size) {
          size = preset.size;
          quantity = Math.ceil(round2(preset.size.width_m * preset.size.height_m));
        } else if (line.quantity != null) {
          quantity = line.quantity;
        } else {
          unpriced.push(unpricedLine(line, 'MISSING_SIZE'));
          continue;
        }
      } else if (line.quantity != null) {
        quantity = line.quantity;
      } else {
        unpriced.push(unpricedLine(line, 'MISSING_SIZE'));
        continue;
      }
    } else if (item.unit_type === 'per_pax') {
      pax = line.pax ?? line.quantity ?? spec.pax;
      if (pax === null) {
        unpriced.push(unpricedLine(line, 'MISSING_PAX_FOR_TIER'));
        continue;
      }
      quantity = pax;
    } else if (item.unit_type === 'flat') {
      quantity = line.quantity ?? 1;
    } else {
      // per_day / per_unit / per_hour
      if (line.quantity != null) {
        quantity = line.quantity;
      } else if (item.is_package) {
        quantity = 1;
      } else {
        unpriced.push(unpricedLine(line, 'MISSING_QUANTITY'));
        continue;
      }
    }

    // per_hour needs hours
    const hours = item.unit_type === 'per_hour' ? line.hours : null;
    if (item.unit_type === 'per_hour' && hours === null) {
      unpriced.push(unpricedLine(line, 'MISSING_HOURS'));
      continue;
    }

    requested.push({
      item,
      spec_line_id: line.id,
      origin: 'requested',
      quantity,
      days: line.days ?? show_days,
      hours,
      // pax: line-level pax for per_pax items; spec.pax for pax-tier packages
      // (used by the §5.4 explanation template "tier C for 1,500 pax").
      pax: pax ?? (item.tier_basis === 'pax' ? spec.pax : null),
      size,
      parent_codes: [],
    });
  }

  // ---- Step 4: expand companions ----
  const { companions, warnings: companionWarnings } = expandCompanions(requested, spec, catalogue);
  warnings.push(...companionWarnings);

  // ---- Step 5: tier selection ----
  const tiered = new Map<ResolvedLine, { tier_label: string | null; rate_sen: number; cost_sen: number | null }>();
  for (const line of [...requested, ...companions]) {
    const item = line.item;
    if (item.tier_basis === null || item.tiers.length === 0) {
      tiered.set(line, { tier_label: null, rate_sen: item.rate_sen, cost_sen: item.cost_sen });
      continue;
    }
    const basisValue =
      item.tier_basis === 'quantity'
        ? line.quantity
        : item.tier_basis === 'pax'
          ? (line.pax ?? spec.pax)
          : line.days;
    if (basisValue === null || basisValue === undefined) {
      // per_pax basis with no pax: mark unpriced if requested; skip companions
      if (line.origin === 'requested') {
        unpriced.push(unpricedLineById(line.spec_line_id!, item.code, 'MISSING_PAX_FOR_TIER'));
      }
      continue;
    }
    const { tier, warning } = selectTier(item, basisValue);
    if (warning) warnings.push(warning);
    // tiers.length > 0 (guarded above) ⇒ selectTier always returns a tier.
    tiered.set(line, {
      tier_label: tier!.label,
      rate_sen: tier!.rate_sen,
      cost_sen: tier!.cost_sen,
    });
  }

  // ---- Step 6: line gross amounts ----
  const allLines = [...requested, ...companions].filter((l) => tiered.has(l));
  const quoteLines = allLines.map((line) => {
    const t = tiered.get(line)!;
    const { item } = line;
    const days = line.days;

    // per_hour is guaranteed hours (MISSING_HOURS filtered in step 3); the
    // other unit types never read hours.
    const hours = line.hours ?? 0;

    let gross_sen: number;
    switch (item.unit_type) {
      case 'per_day':
        gross_sen = line.quantity * t.rate_sen * days;
        break;
      case 'per_unit':
      case 'per_pax':
      case 'flat':
        gross_sen = line.quantity * t.rate_sen;
        break;
      case 'per_hour':
        // hours may be fractional in 0.5 steps: roundHalfUp(quantity × hours × 2 × rate, 2)
        gross_sen = roundHalfUpFn(line.quantity * hours * 2 * t.rate_sen, 2);
        break;
    }

    let cost_sen: number | null = null;
    if (t.cost_sen !== null) {
      switch (item.unit_type) {
        case 'per_day':
          cost_sen = line.quantity * t.cost_sen * days;
          break;
        case 'per_unit':
        case 'per_pax':
        case 'flat':
          cost_sen = line.quantity * t.cost_sen;
          break;
        case 'per_hour':
          cost_sen = roundHalfUpFn(line.quantity * hours * 2 * t.cost_sen, 2);
          break;
      }
    }

    return { line, t, gross_sen, cost_sen };
  });

  // ---- Steps 7–10 (rules: multi-day, rehearsal, surcharge, minimum) ----
  const { lines, warnings: ruleWarnings } = applyLineRules(quoteLines, spec, rules, {
    show_days,
    rehearsal_days,
    show_dates,
    rehearsal_dates,
  });
  warnings.push(...ruleWarnings);

  // ---- Step 10b: owner's job discount ----
  applyJobDiscount(lines, spec.discount ?? null, warnings);

  // ---- Step 11: subtotal ----
  const subtotal_sen = lines.reduce((a, l) => a + l.amount_sen, 0);
  const discount_total_sen = lines.reduce((a, l) => a + l.discount_sen, 0);

  // ---- Steps 12–15 (SST, deposit, balance) — rules.ts B18 ----
  const totals = computeTotals(
    lines,
    rules,
    subtotal_sen,
    discount_total_sen,
    payments_sen,
    warnings,
    catalogue,
  );

  // ---- Step 16: ordering ----
  // sort_order for a line: item lines always reference a catalogue item
  // (UNKNOWN_ITEM filtered in step 3); rule lines (item_code null) sort last.
  const sortOrderOf = (l: QuoteLine): number => {
    if (l.item_code === null) return 999;
    // Invariant: item lines passed the UNKNOWN_ITEM gate in step 3.
    return (catalogue.items[l.item_code] as CatalogueItem).sort_order;
  };

  lines.sort((a, b) => {
    const ca = catalogue.categoryOrder[a.category] ?? 99;
    const cb = catalogue.categoryOrder[b.category] ?? 99;
    if (ca !== cb) return ca - cb;
    const ka = kindOrder(a);
    const kb = kindOrder(b);
    if (ka !== kb) return ka - kb;
    const sa = sortOrderOf(a);
    const sb = sortOrderOf(b);
    if (sa !== sb) return sa - sb;
    // keys are unique per line (item codes / rule ids) — a stable order
    return a.key < b.key ? -1 : 1;
  });

  // ---- Step 17: gear and crew lists ----
  // Item lines always carry their catalogue unit_label; rule lines are excluded.
  const gear_list = lines
    .filter((l) => l.kind === 'item' && catalogue.gearCategories.includes(l.category))
    .map((l) => ({ code: l.item_code!, name: l.name, quantity: l.quantity, unit_label: l.unit_label! }));

  const crew_list = lines
    .filter((l) => l.kind === 'item' && catalogue.crewCategories.includes(l.category))
    .map((l) => ({
      code: l.item_code!,
      name: l.name,
      quantity: l.quantity,
      show_days,
      // item_code is non-null for item lines; unknown codes default to 0.
      rehearsal_days: catalogue.items[l.item_code!]?.rehearsal_applicable ? rehearsal_days : 0,
    }));

  // ---- Step 18: margin + can_approve ----
  const margin = evaluateMargin(lines, spec, catalogue, rules);
  const can_approve = unpriced.length === 0 && !warnings.some((w) => w.severity === 'block');

  return {
    engine_version: ENGINE_VERSION,
    currency: 'MYR',
    show_dates,
    rehearsal_dates,
    show_days,
    rehearsal_days,
    lines,
    unpriced,
    totals,
    warnings,
    gear_list,
    crew_list,
    margin,
    capacity: null,
    can_approve,
  };
}

// ---- helpers ----

function kindOrder(l: { kind: 'item' | 'rehearsal' | 'surcharge' | 'minimum' }): number {
  return { item: 0, rehearsal: 1, surcharge: 2, minimum: 3 }[l.kind];
}

function unpricedLine(
  line: { id: string; free_text: string; item_ref: string | null },
  reason: UnpricedLine['reason'],
): UnpricedLine {
  return { spec_line_id: line.id, free_text: line.free_text, item_ref: line.item_ref, reason };
}

function unpricedLineById(id: string, item_code: string, reason: UnpricedLine['reason']): UnpricedLine {
  return { spec_line_id: id, free_text: item_code, item_ref: item_code, reason };
}

/** Round to 2 decimals (for sqm derivation: 6 × 3.5 = 21.0). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

import { roundHalfUp as roundHalfUpFn, applyBps, formatRM, formatBps } from './money';

/**
 * Job discount (owner's goodwill): split across priced lines in proportion to
 * their amount; the remainder sen goes to the largest line. Never below zero.
 */
function applyJobDiscount(
  lines: QuoteLine[],
  discount: { kind: 'amount'; amount_sen: number } | { kind: 'percent'; bps: number } | null,
  warnings: Warning[],
): void {
  if (!discount) return;
  const base = lines.reduce((a, l) => a + Math.max(0, l.amount_sen), 0);
  if (base === 0) return;
  const wanted = discount.kind === 'percent' ? applyBps(base, discount.bps) : discount.amount_sen;
  const total = Math.min(wanted, base);
  let given = 0;
  let largest = lines[0]!;
  for (const l of lines) {
    if (l.amount_sen > largest.amount_sen) largest = l;
    const share = Math.floor((total * Math.max(0, l.amount_sen)) / base);
    l.discount_sen += share;
    l.amount_sen -= share;
    given += share;
  }
  largest.discount_sen += total - given;
  largest.amount_sen -= total - given;
  warnings.push({
    code: 'JOB_DISCOUNT',
    severity: 'info',
    message: `Discount ${formatRM(total)} applied${discount.kind === 'percent' ? ` (${formatBps(discount.bps)})` : ''}.`,
    message_ms: `Diskaun ${formatRM(total)} diberi.`,
    data: { discount_sen: total },
  });
}
