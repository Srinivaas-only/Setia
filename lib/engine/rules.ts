/**
 * rules.ts — rule application (TECH §5.3 steps 7–10) and totals computation
 * (steps 12–15: SST per rate group, deposit, balance).
 *
 * Line kinds:
 * - item lines: from pricing.ts
 * - REH:<category>: aggregate rehearsal lines (step 8)
 * - SUR:<rule id>:<category>: surcharge lines per category (step 9)
 * - MIN: minimum charge line (step 10)
 *
 * Every rule line carries a real category so SST follows it.
 */

import type { QuoteLine, QuoteTotals, RuleSet, Warning, Catalogue, ResolvedLine } from './types';
import type { JobSpec } from '../domain/jobspec';
import { applyBps, formatBps, roundHalfUp as roundHalfUpFn } from './money';
import { isWeekday } from './dates';
import { explainRehearsal, explainSurcharge, explainMinimum, explainLineFor } from './explain';

type PricedLine = {
  line: import('./types').ResolvedLine;
  t: { tier_label: string | null; rate_sen: number; cost_sen: number | null };
  gross_sen: number;
  cost_sen: number | null;
};

export function applyLineRules(
  priced: PricedLine[],
  spec: JobSpec,
  rules: RuleSet,
  ctx: { show_days: number; rehearsal_days: number; show_dates: string[]; rehearsal_dates: string[] },
): { lines: QuoteLine[]; warnings: Warning[] } {
  const warnings: Warning[] = [];

  // Base item lines
  const lines: QuoteLine[] = priced.map(({ line, t, gross_sen, cost_sen }) => {
    const discount_bps = multiDayBps(rules, line, ctx.show_days);
    const discount_sen = discount_bps > 0 ? applyBps(gross_sen, discount_bps) : 0;
    return {
      key: line.item.code,
      kind: 'item',
      item_code: line.item.code,
      name: line.item.name,
      category: line.item.category,
      unit_type: line.item.unit_type,
      unit_label: line.item.unit_label,
      quantity: line.quantity,
      days: line.item.unit_type === 'per_day' ? line.days : null,
      hours: line.hours,
      pax: line.pax,
      size: line.size,
      tier_label: t.tier_label,
      unit_rate_sen: t.rate_sen,
      gross_sen,
      discount_sen,
      discount_bps,
      amount_sen: gross_sen - discount_sen,
      cost_sen,
      origin: line.origin,
      spec_line_id: line.spec_line_id,
      parent_codes: line.parent_codes,
      explanation: '',
      explanation_ms: '',
    };
  });

  // Fill explanations for item lines (needs full line context).
  for (let i = 0; i < lines.length; i++) {
    const base = priced[i]!;
    const l = lines[i]!;
    const exp = explainItemLine(l, base.line, ctx.show_days);
    l.explanation = exp.en;
    l.explanation_ms = exp.ms ?? exp.en;
  }

  // ---- Step 8: rehearsal days ----
  if (rules.rehearsal && ctx.rehearsal_days > 0) {
    for (const [cat, bps] of Object.entries(rules.rehearsal.by_category)) {
      const eligible = priced.filter(
        ({ line }) =>
          line.item.rehearsal_applicable &&
          line.item.category === cat &&
          (line.item.unit_type === 'per_day' || line.item.unit_type === 'per_hour'),
      );
      if (eligible.length === 0) continue;

      const components: NonNullable<QuoteLine['components']> = [];
      let total = 0;
      for (const { line, t } of eligible) {
        const per_day_sen =
          line.item.unit_type === 'per_day'
            ? line.quantity * t.rate_sen
            : roundHalfUpFn(line.quantity * (line.hours ?? 0) * 2 * t.rate_sen, 2);
        const component = applyBps(per_day_sen * ctx.rehearsal_days, bps);
        components.push({
          item_code: line.item.code,
          name: line.item.name,
          per_day_sen,
          days: ctx.rehearsal_days,
          bps,
          amount_sen: component,
        });
        total += component;
      }
      if (total > 0) {
        const { en, ms } = explainRehearsal(cat, ctx.rehearsal_days, bps, total, lines);
        lines.push({
          key: `REH:${cat}`,
          kind: 'rehearsal',
          item_code: null,
          name: `Rehearsal ${cat}`,
          category: cat,
          unit_type: null,
          unit_label: null,
          quantity: ctx.rehearsal_days,
          days: ctx.rehearsal_days,
          hours: null,
          pax: null,
          size: null,
          tier_label: null,
          unit_rate_sen: 0,
          gross_sen: total,
          discount_sen: 0,
          discount_bps: 0,
          amount_sen: total,
          cost_sen: null,
          origin: 'rule',
          spec_line_id: null,
          parent_codes: [],
          explanation: en,
          explanation_ms: ms,
          components,
        });
      }
    }
  }

  // ---- Step 9: surcharges ----
  for (const rule of rules.surcharges) {
    if (!surchargeApplies(rule.when, spec, ctx.show_dates)) continue;
    for (const cat of rule.categories) {
      const base = lines
        .filter((l) => l.kind === 'item' && l.category === cat)
        .reduce((a, l) => a + l.amount_sen, 0);
      if (base <= 0) continue;
      const amount =
        rule.bps !== undefined
          ? applyBps(base, rule.bps)
          : (rule.flat_sen ?? 0);
      if (amount <= 0) continue;
      const { en, ms } = explainSurcharge(rule.label, rule.bps, cat, base);
      lines.push({
        key: `SUR:${rule.id}:${cat}`,
        kind: 'surcharge',
        item_code: null,
        name: `${rule.label} (${cat})`,
        category: cat,
        unit_type: null,
        unit_label: null,
        quantity: 1,
        days: null,
        hours: null,
        pax: null,
        size: null,
        tier_label: null,
        unit_rate_sen: 0,
        gross_sen: amount,
        discount_sen: 0,
        discount_bps: 0,
        amount_sen: amount,
        cost_sen: null,
        origin: 'rule',
        spec_line_id: null,
        parent_codes: [],
        explanation: en,
        explanation_ms: ms,
      });
    }
  }

  // ---- Step 10: minimum charge ----
  if (rules.minimum) {
    const pre = lines.reduce((a, l) => a + l.amount_sen, 0);
    if (pre < rules.minimum.subtotal_sen) {
      const amount = rules.minimum.subtotal_sen - pre;
      const { en, ms } = explainMinimum(rules.minimum.subtotal_sen, pre);
      warnings.push({
        code: 'MIN_CHARGE_APPLIED',
        severity: 'info',
        message: `${rules.minimum.label}: job value ${pre} sen is below the minimum.`,
        message_ms: `${rules.minimum.label}: nilai kerja ${pre} sen di bawah minimum.`,
      });
      lines.push({
        key: 'MIN',
        kind: 'minimum',
        item_code: null,
        name: rules.minimum.label,
        category: rules.minimum.category,
        unit_type: null,
        unit_label: null,
        quantity: 1,
        days: null,
        hours: null,
        pax: null,
        size: null,
        tier_label: null,
        unit_rate_sen: 0,
        gross_sen: amount,
        discount_sen: 0,
        discount_bps: 0,
        amount_sen: amount,
        cost_sen: null,
        origin: 'rule',
        spec_line_id: null,
        parent_codes: [],
        explanation: en,
        explanation_ms: ms,
      });
    }
  }

  return { lines, warnings };
}

// ---- Steps 12–15: SST, deposit, balance ----
export function computeTotals(
  lines: QuoteLine[],
  rules: RuleSet,
  subtotal_sen: number,
  discount_total_sen: number,
  payments_sen: number[],
  warnings: Warning[],
  catalogue?: Catalogue,
): QuoteTotals {
  // ---- Step 12: SST grouped by rate, rounded once per rate group ----
  let tax_lines: QuoteTotals['tax_lines'] = [];
  let taxable_sen = 0;
  let tax_sen = 0;

  const tax = rules.tax;
  if (tax && tax.sst_registered) {
    // Group lines by rate
    const groups = new Map<number, { categories: Set<string>; taxable: number }>();
    for (const l of lines) {
      const rate = tax.rate_bps_by_category[l.category] ?? tax.default_rate_bps;
      if (rate <= 0) continue; // 0 = exempt: no tax line, excluded from taxable
      let g = groups.get(rate);
      if (!g) {
        g = { categories: new Set<string>(), taxable: 0 };
        groups.set(rate, g);
      }
      g.taxable += l.amount_sen;
      g.categories.add(l.category);
    }
    for (const [rate, g] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
      const taxForRate = applyBps(g.taxable, rate);
      // Spec §5.3 step 12: label per group uses categoryLabels of the group's
      // categories, in categoryOrder, joined with ' & '.
      const orderedCats = [...g.categories].sort(
        (a, b) => (catalogue?.categoryOrder[a] ?? 99) - (catalogue?.categoryOrder[b] ?? 99),
      );
      const labelCats = orderedCats.map((c) => catalogue?.categoryLabels[c] ?? c);
      tax_lines.push({
        label: `SST ${formatBps(rate)} (${labelCats.join(' & ')})`,
        rate_bps: rate,
        categories: orderedCats,
        taxable_sen: g.taxable,
        tax_sen: taxForRate,
      });
      taxable_sen += g.taxable;
      tax_sen += taxForRate;
    }
  }

  const total_sen = subtotal_sen + tax_sen;

  // ---- Step 14: deposit ----
  let deposit_required_sen = 0;
  let deposit_rate_bps = 0;
  let deposit_basis: 'subtotal' | 'total' | null = null;
  if (rules.deposit) {
    const basisAmount = rules.deposit.basis === 'subtotal' ? subtotal_sen : total_sen;
    deposit_required_sen = roundTo(applyBps(basisAmount, rules.deposit.rate_bps), rules.deposit.round_to_sen);
    deposit_rate_bps = rules.deposit.rate_bps;
    deposit_basis = rules.deposit.basis;
  }

  // ---- Step 15: payments, outstanding, balance ----
  const amount_paid_sen = payments_sen.reduce((a, p) => a + p, 0);
  const deposit_outstanding_sen = Math.max(0, deposit_required_sen - amount_paid_sen);
  const balance_due_sen = total_sen - amount_paid_sen;
  if (balance_due_sen < 0) {
    warnings.push({
      code: 'OVERPAID',
      severity: 'warn',
      message: 'More has been paid than the total.',
      message_ms: 'Jumlah bayaran melebihi jumlah keseluruhan.',
    });
  }

  return {
    subtotal_sen,
    discount_total_sen,
    sst_registered: tax ? tax.sst_registered : false,
    tax_lines,
    taxable_sen,
    tax_sen,
    total_sen,
    deposit_rate_bps,
    deposit_basis,
    deposit_required_sen,
    amount_paid_sen,
    deposit_outstanding_sen,
    balance_due_sen,
  };
}

// ---- helpers ----

function multiDayBps(rules: RuleSet, line: import('./types').ResolvedLine, show_days: number): number {
  if (!rules.multiDay) return 0;
  if (line.item.unit_type !== 'per_day') return 0;
  if (!rules.multiDay.categories.includes(line.item.category)) return 0;
  // Line days, show days only — rehearsal days never count.
  let bps = 0;
  for (const t of rules.multiDay.tiers) {
    if (line.days >= t.min_days) bps = Math.max(bps, t.bps);
  }
  return bps;
}

function surchargeApplies(
  when: RuleSet['surcharges'][number]['when'],
  spec: JobSpec,
  show_dates: string[],
): boolean {
  switch (when.type) {
    case 'always':
      return true;
    case 'weekday':
      return show_dates.some((d) => when.days.some((wd) => isWeekday(d, wd)));
    case 'date_range':
      return show_dates.some((d) => d >= when.from && d <= when.to);
    case 'flag':
      return spec.flags[when.flag] === true;
  }
}

function roundTo(x: number, u: number): number {
  return roundHalfUpFn(x, u) * u;
}

// Item-line explanation helper lives here to avoid a circular import with explain.ts
function explainItemLine(
  l: QuoteLine,
  line: ResolvedLine,
  show_days: number,
): { en: string; ms?: string } {
  return explainLineFor(l, line, show_days);
}
