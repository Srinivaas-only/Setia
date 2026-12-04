/**
 * explain.ts — "why this price" strings (TECH §5.4).
 * Templates (EN; BM equivalents). RM values via formatRM, quantities with
 * thousands separators.
 */

import { formatRM, formatBps } from './money';
import type { QuoteLine, ResolvedLine, Catalogue } from './types';

function fmtQty(n: number): string {
  return n.toLocaleString('en-US');
}

/** Item-line explanations (step-6 lines, pre-rules). */
export function explainLineFor(l: QuoteLine, line: ResolvedLine, show_days: number): { en: string; ms?: string } {
  const { item } = line;

  // per_day lines always carry days (resolved as line.days ?? show_days);
  // per_hour lines always carry hours (MISSING_HOURS filtered upstream).
  const days = l.days ?? show_days;
  const hours = l.hours ?? 0;

  let en: string;

  switch (item.unit_type) {
    case 'per_day': {
      if (item.unit_label === 'sqm' && l.size) {
        const tierSuffix = l.tier_label ? ` (tier ${l.tier_label}: ${tierRangeFor(item.tiers, l.tier_label, 'sqm')})` : '';
        en = `${l.name} ${trimNum(l.size.width_m)}m × ${trimNum(l.size.height_m)}m = ${fmtQty(l.quantity)} sqm × ${days} ${dayWord(days)} @ ${formatRM(l.unit_rate_sen)}/sqm/day${tierSuffix}`;
      } else if (item.is_package && item.tier_basis === 'pax') {
        // §5.4: `{name}, tier {L} for {pax} pax ({min}–{max}) × {days} day(s) @ {rate}/day`
        // pax is set at resolution time (pricing step 3) for pax-tier packages.
        const tierRange = l.tier_label ? tierRangeFor(item.tiers, l.tier_label, 'pax').replace(/ pax$/, '') : '';
        // l.pax mirrors line.pax (pricing step 3) — non-null once priced.
        en = `${l.name}, tier ${l.tier_label} for ${fmtQty(l.pax!)} pax${tierRange ? ` (${tierRange})` : ''} × ${days} ${dayWord(days)} @ ${formatRM(l.unit_rate_sen)}/day`;
      } else {
        en = `${fmtQty(l.quantity)} × ${l.name} × ${days} ${dayWord(days)} @ ${formatRM(l.unit_rate_sen)}/day`;
      }
      break;
    }
    case 'per_pax': {
      const tierSuffix = l.tier_label ? ` (tier ${l.tier_label}: ${tierRangeFor(item.tiers, l.tier_label, 'pax')})` : '';
      // pax is resolved from line.pax ?? line.quantity ?? spec.pax (pricing
      // step 3), so l.pax is always set for priced per_pax lines.
      en = `${fmtQty(l.pax!)} pax × ${l.name} @ ${formatRM(l.unit_rate_sen)}/pax${tierSuffix}`;
      break;
    }
    case 'flat':
      en = `${l.name}, flat per job`;
      break;
    case 'per_hour':
      en = `${fmtQty(l.quantity)} × ${trimNum(hours)} h × ${l.name} @ ${formatRM(l.unit_rate_sen)}/h`;
      break;
    case 'per_unit':
      en = `${fmtQty(l.quantity)} × ${l.name} @ ${formatRM(l.unit_rate_sen)}/${l.unit_label}`;
      break;
  }

  // companion suffix
  if (l.origin === 'companion' && l.parent_codes.length > 0) {
    en += ` — added with ${l.parent_codes.join(', ')}`;
  }

  // multi-day suffix
  if (l.discount_bps > 0) {
    en += ` − ${formatBps(l.discount_bps)} multi-day discount (${l.days} days) = ${formatRM(l.amount_sen)}`;
  }

  return { en };
}

function tierRangeFor(
  tiers: { label: string; min: number; max: number | null }[],
  label: string | null,
  unit: string,
): string {
  // Callers guard `l.tier_label ?` and tier labels come from selectTier over
  // this same list, so label is set and always found.
  const t = tiers.find((x) => x.label === label)!;
  const fmt = (n: number) => n.toLocaleString('en-US');
  return t.max === null ? `${fmt(t.min)}+ ${unit}` : `${fmt(t.min)}–${fmt(t.max)} ${unit}`;
}

function dayWord(days: number): string {
  return days === 1 ? 'day' : 'days';
}

function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n).replace(/0+$/, '').replace(/\.$/, '');
}

// ---- Rule-line explanations ----

export function explainRehearsal(
  cat: string,
  days: number,
  bps: number,
  total: number,
  _lines: QuoteLine[],
): { en: string; ms: string } {
  const en = `Rehearsal ${cat}: ${days} day(s) × ${formatBps(bps)} of per-day rates = ${formatRM(total)}`;
  const ms = `Raptai ${cat}: ${days} hari × ${formatBps(bps)} daripada kadar harian = ${formatRM(total)}`;
  return { en, ms };
}

export function explainSurcharge(
  label: string,
  bps: number | undefined,
  cat: string,
  base: number,
): { en: string; ms: string } {
  const pct = bps !== undefined ? `: ${formatBps(bps)} of ${cat} ${formatRM(base)}` : '';
  const en = `${label}${pct}`;
  const ms = `${label}${pct}`;
  return { en, ms };
}

export function explainMinimum(min: number, pre: number): { en: string; ms: string } {
  const en = `Minimum charge ${formatRM(min)}; job value ${formatRM(pre)}`;
  const ms = `Caj minimum ${formatRM(min)}; nilai kerja ${formatRM(pre)}`;
  return { en, ms };
}
