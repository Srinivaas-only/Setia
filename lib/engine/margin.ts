/**
 * margin.ts — evaluateMargin (TECH §5.7).
 * Never blocks approval; MARGIN_BELOW_FLOOR / OVERTIME_NOT_CHARGED are 'warn'.
 */

import type { QuoteLine, RuleSet, Catalogue, MarginReport } from './types';
import type { JobSpec } from '../domain/jobspec';
import { roundHalfUp, formatBps, formatRM } from './money';
import { applyBps } from './money';

export function evaluateMargin(
  lines: QuoteLine[],
  spec: JobSpec,
  catalogue: Catalogue,
  rules: RuleSet,
): MarginReport | null {
  if (!rules.margin) return null;
  const floor_bps = rules.margin.floor_bps;

  let revenue_sen = 0;
  let cost_sen = 0;
  let covered_revenue_sen = 0;

  for (const l of lines) {
    if (l.kind === 'surcharge' || l.kind === 'minimum') {
      // Surcharge/MIN lines count as revenue with zero cost (§5.7 rule 1).
      revenue_sen += l.amount_sen;
      covered_revenue_sen += l.amount_sen;
      continue;
    }
    if (l.kind === 'rehearsal') {
      // Rehearsal lines count as revenue; their cost comes from components
      // (component cost = roundHalfUp(amount × item_cost, item_rate)), not
      // from the line's own cost_sen (always null for rule lines).
      revenue_sen += l.amount_sen;
      let rehearsalCost = 0;
      for (const c of l.components ?? []) {
        const item = catalogue.items[c.item_code];
        if (item && item.cost_sen !== null && item.rate_sen > 0) {
          rehearsalCost += roundHalfUp(c.amount_sen * item.cost_sen, item.rate_sen);
        }
      }
      cost_sen += rehearsalCost;
      continue;
    }
    if (l.cost_sen === null || l.cost_sen === undefined) {
      // Excluded from both revenue and cost (§5.7 rule 1).
      continue;
    }
    revenue_sen += l.amount_sen;
    covered_revenue_sen += l.amount_sen;

    cost_sen += l.cost_sen;
  }

  // ---- Uncharged overtime (§5.7 rule 2) ----
  let uncharged_ot: MarginReport['uncharged_ot'] = null;
  if (rules.overtime && spec.hours_per_day && spec.hours_per_day > rules.overtime.crew_day_hours) {
    const hasOtLine = lines.some((l) => l.item_code === rules.overtime!.ot_item_code);
    if (!hasOtLine) {
      const otEligibleQty = lines
        .filter((l) => {
          const item = l.item_code ? catalogue.items[l.item_code] : undefined;
          return item?.ot_eligible === true;
        })
        .reduce((a, l) => a + l.quantity, 0);
      const crew_hours =
        otEligibleQty * (spec.hours_per_day - rules.overtime.crew_day_hours) * Math.max(1, spec.show_dates.length);
      const est_cost_sen = crew_hours * rules.overtime.ot_cost_per_hour_sen;
      const otItem = catalogue.items[rules.overtime.ot_item_code];
      const suggested_price_sen = otItem ? crew_hours * otItem.rate_sen : 0;
      if (crew_hours > 0) {
        uncharged_ot = { crew_hours, est_cost_sen, suggested_price_sen };
        cost_sen += est_cost_sen;
      }
    }
  }

  const margin_bps = revenue_sen > 0 ? roundHalfUp((revenue_sen - cost_sen) * 10000, revenue_sen) : 0;
  const covered_revenue_bps = revenue_sen > 0 ? roundHalfUp(covered_revenue_sen * 10000, revenue_sen) : 0;
  const below_floor = margin_bps < floor_bps;

  let message: string | null = null;
  let message_ms: string | null = null;
  if (below_floor) {
    message = `This quote's margin is ${formatBps(margin_bps)}, below your usual ${formatBps(floor_bps)}.`;
    message_ms = `Margin sebut harga ini ${formatBps(margin_bps)}, di bawah biasa anda ${formatBps(floor_bps)}.`;
    if (uncharged_ot) {
      message += ` Crew overtime isn't charged (${uncharged_ot.crew_hours} crew-hours, about ${formatRM(uncharged_ot.suggested_price_sen)}).`;
      message_ms += ` Overtime kru tidak dicaj (${uncharged_ot.crew_hours} jam-kru, lebih kurang ${formatRM(uncharged_ot.suggested_price_sen)}).`;
    }
  }

  return {
    revenue_sen,
    cost_sen,
    margin_bps,
    floor_bps,
    covered_revenue_bps,
    uncharged_ot,
    below_floor,
    message,
    message_ms,
  };
}
