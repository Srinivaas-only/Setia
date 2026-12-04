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

  let en: string;

  switch (item.unit_type) {
    case 'per_day': {
      if (item.unit_label === 'sqm' && l.size) {
        const tierSuffix = l.tier_label ? ` (tier ${l.tier_label}: ${tierRangeFor(item.tiers, l.tier_label, 'sqm')})` : '';
        en = `${l.name} ${trimNum(l.size.width_m)}m × ${trimNum(l.size.height_m)}m = ${fmtQty(l.quantity)} sqm × ${l.days ?? show_days} ${dayWord(l.days ?? show_days)} @ ${formatRM(l.unit_rate_sen)}/sqm/day${tierSuffix}`;
      } else if (item.is_package && item.tier_basis === 'pax') {
        const tierSuffix = l.tier_label ? ` (${tierRangeFor(item.tiers, l.tier_label, 'pax')})` : '';
        en = `${l.name}, tier ${l.tier_label} for ${fmtQty(l.pax ?? line.pax ?? 0)} pax${tierSuffix} × ${l.days ?? show_days} ${dayWord(l.days ?? show_days)} @ ${formatRM(l.unit_rate_sen)}/day`;
      } else {
        en = `${fmtQty(l.quantity)} × ${l.name} × ${l.days ?? show_days} ${dayWord(l.days ?? show_days)} @ ${formatRM(l.unit_rate_sen)}/day`;
      }
      break;
    }
    case 'per_pax': {
      const tierSuffix = l.tier_label ? ` (tier ${l.tier_label}: ${tierRangeFor(item.tiers, l.tier_label, 'pax')})` : '';
      en = `${fmtQty(l.pax ?? l.quantity)} pax × ${l.name} @ ${formatRM(l.unit_rate_sen)}/pax${tierSuffix}`;
      break;
    }
    case 'flat':
      en = `${l.name}, flat per job`;
      break;
    case 'per_hour':
      en = `${fmtQty(l.quantity)} × ${trimNum(l.hours ?? 0)} h × ${l.name} @ ${formatRM(l.unit_rate_sen)}/h`;
      break;
    case 'per_unit':
      en = `${fmtQty(l.quantity)} × ${l.name} @ ${formatRM(l.unit_rate_sen)}/${l.unit_label}`;
      break;
  }

  // companion suffix
  if (l.origin === 'companion' && l.parent_codes.length > 0) {
    en += ` — added with ${parentNames(l.parent_codes)}`;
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
  if (!label) return '';
  const t = tiers.find((x) => x.label === label);
  if (!t) return '';
  return t.max === null ? `${t.min}+ ${unit}` : `${t.min}–${t.max} ${unit}`;
}

function dayWord(days: number): string {
  return days === 1 ? 'day' : 'days';
}

function parentNames(codes: string[]): string {
  return codes.join(', ');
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
