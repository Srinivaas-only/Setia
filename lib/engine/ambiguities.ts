/**
 * ambiguities.ts — findAmbiguities (TECH §5.9). Deterministic.
 *
 * Priority (lowest number asked first):
 *  1 JOB_TARGET_UNCLEAR  (options: 3 most recent open jobs + "New job") —
 *    emitted by the pipeline when routing; the engine detects spec-level
 *    ambiguities only. We model priority 1 but never emit it here.
 *  2 MISSING_SHOW_DATES (parsed candidate dates if any, else free text)
 *  3 MISSING_PAX when a pax-tiered item or per_pax line exists
 *    (options: tier boundaries → set_pax with the tier's max)
 *  4 MISSING_SIZE (options: item presets → update_line{preset_id,size})
 *  5 ITEM_AMBIGUOUS (line confidence < min or prematch top-2 within 0.1)
 *  6 UNKNOWN_ITEM (options: top 2 alias candidates + skip)
 *  7 MISSING_QUANTITY (options from presets or [2,4,8,12] filtered by owned)
 *  8 LOW_FIELD_CONFIDENCE
 *  9 MISSING_VENUE (non-blocking unless required)
 * Only the FIRST ambiguity becomes a question; after the answer the engine
 * re-runs and asks the next, up to max_questions_per_run; remaining
 * non-blocking ones become assumptions.
 */

import type { Catalogue } from './types';
import type { JobSpec, Prematch } from '../domain/jobspec';
import type { VerticalConfig } from '../domain/vertical-config';
import type { ChangeOp } from '../domain/ops';

export type Ambiguity = {
  code:
    | 'JOB_TARGET_UNCLEAR'
    | 'MISSING_SHOW_DATES'
    | 'MISSING_PAX'
    | 'MISSING_SIZE'
    | 'ITEM_AMBIGUOUS'
    | 'UNKNOWN_ITEM'
    | 'MISSING_QUANTITY'
    | 'LOW_FIELD_CONFIDENCE'
    | 'MISSING_VENUE';
  field_path: string;
  priority: number;
  blocking: boolean;
  candidate_options: { id: string; label: string; ops: ChangeOp[] }[];
};

export function findAmbiguities(
  spec: JobSpec,
  catalogue: Catalogue,
  cfg: VerticalConfig,
  prematches: Prematch[],
): Ambiguity[] {
  const amb: Ambiguity[] = [];
  const th = cfg.thresholds;
  const required = new Set(cfg.required_fields);

  // ---- 2. MISSING_SHOW_DATES ----
  if (spec.show_dates.length === 0) {
    amb.push({
      code: 'MISSING_SHOW_DATES',
      field_path: 'show_dates',
      priority: 2,
      blocking: required.has('show_dates'),
      candidate_options: [],
    });
  }

  // ---- 3. MISSING_PAX ----
  const paxTiered = spec.lines.some((l) => {
    if (!l.item_ref) return false;
    const item = catalogue.items[l.item_ref];
    return item?.tier_basis === 'pax' || item?.unit_type === 'per_pax';
  });
  if (spec.pax === null && (paxTiered || required.has('pax'))) {
    const options = paxTierOptions(catalogue);
    amb.push({
      code: 'MISSING_PAX',
      field_path: 'pax',
      priority: 3,
      blocking: true, // pricing cannot proceed for pax-tiered/per_pax lines
      candidate_options: options,
    });
  }

  // ---- 4. MISSING_SIZE ----
  for (const l of spec.lines) {
    if (!l.item_ref) continue;
    const item = catalogue.items[l.item_ref];
    if (!item || item.unit_label !== 'sqm') continue;
    if (l.size === null && l.preset_id === null && l.quantity === null) {
      const options = item.presets.map((p, i) => ({
        id: `o${i + 1}`,
        label: p.label,
        ops: [
          {
            op: 'update_line',
            target: { line_id: l.id },
            set: { preset_id: p.id, ...(p.size ? { size: p.size } : {}) },
            evidence: l.free_text,
            confidence: 1,
          } as ChangeOp,
        ],
      }));
      amb.push({
        code: 'MISSING_SIZE',
        field_path: `lines[${l.id}].size`,
        priority: 4,
        blocking: true,
        candidate_options: options,
      });
    }
  }

  // ---- 5. ITEM_AMBIGUOUS ----
  for (const l of spec.lines) {
    if (l.item_ref === null) continue;
    if (l.confidence < th.min_line_confidence) {
      const options = topAlternatives(l.item_ref, catalogue, forLine(prematches, l.free_text), l.id);
      amb.push({
        code: 'ITEM_AMBIGUOUS',
        field_path: `lines[${l.id}].item_ref`,
        priority: 5,
        blocking: true,
        candidate_options: options,
      });
    } else if (prematchConflicted(l.item_ref, forLine(prematches, l.free_text), th)) {
      const options = topAlternatives(l.item_ref, catalogue, forLine(prematches, l.free_text), l.id);
      amb.push({
        code: 'ITEM_AMBIGUOUS',
        field_path: `lines[${l.id}].item_ref`,
        priority: 5,
        blocking: true,
        candidate_options: options,
      });
    }
  }

  // ---- 6. UNKNOWN_ITEM ----
  for (const l of spec.lines) {
    if (l.item_ref !== null) continue;
    const candidates = aliasCandidates(l.free_text, catalogue, forLine(prematches, l.free_text)).slice(0, 2);
    const options: Ambiguity['candidate_options'] = candidates.map((c, i) => ({
      id: `o${i + 1}`,
      label: `${c.name} (${c.code})`,
      ops: [
        {
          op: 'update_line',
          target: { line_id: l.id },
          set: { item_ref: c.code },
          evidence: l.free_text,
          confidence: 1,
        } as ChangeOp,
      ],
    }));
    options.push({
      id: `o${candidates.length + 1}`,
      label: 'Not something we offer — skip',
      ops: [
        { op: 'remove_line', target: { line_id: l.id }, evidence: l.free_text, confidence: 1 } as ChangeOp,
      ],
    });
    amb.push({
      code: 'UNKNOWN_ITEM',
      field_path: `lines[${l.id}].item_ref`,
      priority: 6,
      blocking: true,
      candidate_options: options,
    });
  }

  // ---- 7. MISSING_QUANTITY ----
  for (const l of spec.lines) {
    if (!l.item_ref || l.quantity !== null) continue;
    const item = catalogue.items[l.item_ref];
    if (!item || item.is_package || item.unit_type === 'flat' || item.unit_label === 'sqm') continue;
    if (l.size || l.preset_id) continue;
    const presetQty = item.presets.map((p) => p.quantity).filter((q): q is number => q !== undefined);
    const qtyChoices = presetQty.length > 0 ? presetQty : [2, 4, 8, 12];
    const options = qtyChoices.map((q, i) => ({
      id: `o${i + 1}`,
      label: String(q),
      ops: [
        {
          op: 'update_line',
          target: { line_id: l.id },
          set: { quantity: q },
          evidence: l.free_text,
          confidence: 1,
        } as ChangeOp,
      ],
    }));
    amb.push({
      code: 'MISSING_QUANTITY',
      field_path: `lines[${l.id}].quantity`,
      priority: 7,
      blocking: false,
      candidate_options: options,
    });
  }

  // ---- 8. LOW_FIELD_CONFIDENCE ----
  for (const [field, conf] of Object.entries(spec.field_confidence)) {
    if (field === 'show_dates' || field === 'venue' || field === 'pax') {
      if (conf < th.min_field_confidence) {
        amb.push({
          code: 'LOW_FIELD_CONFIDENCE',
          field_path: field,
          priority: 8,
          blocking: required.has(field as 'show_dates' | 'venue' | 'pax'),
          candidate_options: [],
        });
      }
    }
  }

  // ---- 9. MISSING_VENUE ----
  if (spec.venue === null) {
    amb.push({
      code: 'MISSING_VENUE',
      field_path: 'venue',
      priority: 9,
      blocking: required.has('venue'),
      candidate_options: [],
    });
  }

  amb.sort((a, b) => a.priority - b.priority);
  return amb;
}

// ---- option builders ----

function paxTierOptions(catalogue: Catalogue): Ambiguity['candidate_options'] {
  // Tier boundaries from pax-tiered items: one option per tier, labelled by
  // its range; unbounded top tier labelled "X+" with pax = its min.
  // (§5.9: "options: tier boundaries, e.g. 'Up to 300', '301–800', …".)
  const tiers: { label: string; min: number; max: number | null }[] = [];
  for (const item of Object.values(catalogue.items)) {
    if (item.tier_basis === 'pax') {
      for (const t of item.tiers) {
        if (!tiers.some((x) => x.label === t.label && x.min === t.min && x.max === t.max)) {
          tiers.push({ label: t.label, min: t.min, max: t.max });
        }
      }
    }
  }
  tiers.sort((a, b) => a.min - b.min);
  if (tiers.length === 0) return [];

  return tiers.map((t, i) => {
    const label =
      t.max === null
        ? `${fmt(t.min)}+`
        : i === 0
          ? `Up to ${fmt(t.max)}`
          : `${fmt(t.min)}–${fmt(t.max)}`;
    const pax = t.max ?? t.min;
    return {
      id: `o${i + 1}`,
      label,
      ops: [{ op: 'set_pax', pax, evidence: 'pax tier boundary', confidence: 1 } as ChangeOp],
    };
  });
}

function topAlternatives(
  currentCode: string,
  catalogue: Catalogue,
  prematches: Prematch[],
  lineId: string,
): Ambiguity['candidate_options'] {
  // Top 3 candidate codes by prematch score (excluding none), plus skip.
  const scores = new Map<string, number>();
  for (const p of prematches) {
    scores.set(p.code, Math.max(scores.get(p.code) ?? 0, p.score));
  }
  const current = catalogue.items[currentCode];
  if (current) scores.set(currentCode, 2); // the current reading is offered first
  const top = [...scores.entries()]
    .filter(([code]) => catalogue.items[code])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const options: Ambiguity['candidate_options'] = top.map(([code], i) => {
    const item = catalogue.items[code]!;
    return {
      id: `o${i + 1}`,
      label: `${item.name} (${item.code})`,
      ops: [
        {
          op: 'update_line',
          target: { line_id: lineId },
          set: { item_ref: code },
          evidence: 'clarification',
          confidence: 1,
        } as ChangeOp,
      ],
    };
  });
  options.push({
    id: `o${top.length + 1}`,
    label: 'Skip this item',
    ops: [{ op: 'remove_line', target: { line_id: lineId }, evidence: 'clarification', confidence: 1 } as ChangeOp],
  });
  return options;
}

function aliasCandidates(
  free_text: string,
  catalogue: Catalogue,
  prematches: Prematch[],
): { code: string; name: string; score: number }[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const text = norm(free_text);
  const out: { code: string; name: string; score: number }[] = [];
  for (const item of Object.values(catalogue.items)) {
    let best = 0;
    for (const alias of [item.name, ...item.aliases]) {
      const a = norm(alias);
      if (a && (text.includes(a) || a.includes(text))) {
        best = Math.max(best, a === text ? 1.0 : 0.7);
      }
    }
    if (best > 0) out.push({ code: item.code, name: item.name, score: best });
  }
  // also consider prematches for the same phrase
  for (const p of prematches) {
    if (catalogue.items[p.code] && !out.some((o) => o.code === p.code)) {
      out.push({ code: p.code, name: catalogue.items[p.code]!.name, score: p.score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Only the alias hits that came from this line's own words. */
function forLine(prematches: Prematch[], freeText: string): Prematch[] {
  const clean = (v: string) => ` ${v.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()} `;
  const text = clean(freeText);
  return prematches.filter((p) => text.includes(clean(p.phrase)));
}

/** Ask when this line's words point at another item at least as strongly as at the chosen one. */
function prematchConflicted(code: string, prematches: Prematch[], th: { alias_prematch_min: number }): boolean {
  const best = (match: (c: string) => boolean) => Math.max(0, ...prematches.filter((p) => match(p.code)).map((p) => p.score));
  const chosen = best((c) => c === code);
  const other = best((c) => c !== code);
  return chosen < 1 && other >= th.alias_prematch_min && other >= chosen - 0.1;
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}
