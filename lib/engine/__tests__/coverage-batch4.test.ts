/**
 * coverage-batch4.test.ts — direct unit tests of exported engine internals
 * for branches unreachable through priceQuote alone (B24).
 */

import { describe, it, expect } from 'vitest';
import { evaluateMargin } from '../margin';
import { computeTotals, applyLineRules } from '../rules';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import type { QuoteLine, ResolvedLine } from '../types';

const cat = demoAVCatalogue;

function itemLine(over: Partial<QuoteLine>): QuoteLine {
  return {
    key: 'SYN',
    kind: 'item',
    item_code: 'MIC-WL-HH',
    name: 'Wireless handheld mic',
    category: 'equipment',
    unit_type: 'per_day',
    unit_label: 'pcs',
    quantity: 1,
    days: 1,
    hours: null,
    pax: null,
    size: null,
    tier_label: null,
    unit_rate_sen: 15000,
    gross_sen: 15000,
    discount_sen: 0,
    discount_bps: 0,
    amount_sen: 15000,
    cost_sen: 1000,
    origin: 'requested',
    spec_line_id: 'l1',
    parent_codes: [],
    explanation: '',
    explanation_ms: '',
    ...over,
  };
}

// ---- evaluateMargin direct calls ----
describe('evaluateMargin — direct unit branches', () => {
  it('rehearsal line without components contributes revenue but no component cost', () => {
    const rehLine: QuoteLine = {
      ...itemLine({}),
      key: 'REH:equipment',
      kind: 'rehearsal',
      item_code: null,
      name: 'Rehearsal equipment',
      category: 'equipment',
      quantity: 2,
      amount_sen: 30000,
      cost_sen: null,
      origin: 'rule',
      components: undefined,
    };
    const m = evaluateMargin([itemLine({}), rehLine], MITEC_V1, cat, demoAVRules)!;
    expect(m.revenue_sen).toBe(45000);
    expect(m.cost_sen).toBe(1000);
  });

  it('rule lines are skipped when scanning for ot_eligible crew (item_code null)', () => {
    // hours_per_day 14 > 10, OT item not on quote, but the only crew-ish line
    // is a rule line (item_code null) → crew_hours 0 → no uncharged OT.
    const surLine: QuoteLine = {
      ...itemLine({}),
      key: 'SUR:x:equipment',
      kind: 'surcharge',
      item_code: null,
      name: 'S',
      amount_sen: 5000,
      cost_sen: null,
      origin: 'rule',
      category: 'crew',
    };
    const m = evaluateMargin([surLine], { ...MITEC_V1, hours_per_day: 14 }, cat, demoAVRules)!;
    expect(m.uncharged_ot).toBeNull();
  });

  it('rehearsal component for an item missing from the catalogue adds zero cost', () => {
    const rehLine: QuoteLine = {
      ...itemLine({}),
      key: 'REH:equipment',
      kind: 'rehearsal',
      item_code: null,
      amount_sen: 30000,
      cost_sen: null,
      origin: 'rule',
      components: [{ item_code: 'GHOST', name: 'Ghost', per_day_sen: 30000, days: 1, bps: 5000, amount_sen: 15000 }],
    };
    const m = evaluateMargin([rehLine], MITEC_V1, cat, demoAVRules)!;
    expect(m.revenue_sen).toBe(30000);
    expect(m.cost_sen).toBe(0);
  });
});

// ---- computeTotals without catalogue (optional param) ----
describe('computeTotals — no catalogue', () => {
  it('groups categories without order/label info (raw keys, order 99)', () => {
    const lines = [itemLine({ category: 'zzz', amount_sen: 10000 }), itemLine({ category: 'aaa', amount_sen: 10000 })];
    const warnings: never[] = [] as never[];
    const totals = computeTotals(lines, demoAVRules, 20000, 0, [], warnings as never);
    // zzz + aaa not in rate map → default 800; one rate group; label uses
    // raw category keys ordered by the 99 fallback → original set order
    expect(totals.tax_sen).toBe(1600); // 800 bps × 20,000
    expect(totals.tax_lines).toHaveLength(1);
    expect(totals.tax_lines[0]!.label).toBe('SST 8% (zzz & aaa)');
  });
});

// ---- applyLineRules: per_hour rehearsal component with hours null ----
describe('applyLineRules — per_hour component arm', () => {
  it('per_hour eligible line with hours uses the hourly per-day formula', () => {
    // Build a ResolvedLine for a per_hour crew item that is
    // rehearsal_applicable (CRW-OT is not, so use a synth item view).
    const synthItem = { ...cat.items['CRW-OT']!, rehearsal_applicable: true };
    const resolved: ResolvedLine = {
      item: synthItem,
      spec_line_id: 'l1',
      origin: 'requested',
      quantity: 2,
      days: 1,
      hours: 1.5,
      pax: null,
      size: null,
      parent_codes: [],
    };
    const priced = [
      { line: resolved, t: { tier_label: null, rate_sen: 6000, cost_sen: 4500 }, gross_sen: 18000, cost_sen: 13500 },
    ];
    const { lines, warnings } = applyLineRules(priced, MITEC_V1, { ...demoAVRules, minimum: null }, {
      show_days: 1,
      rehearsal_days: 1,
      show_dates: ['2026-12-14'],
      rehearsal_dates: ['2026-12-13'],
    });
    const reh = lines.find((l) => l.key === 'REH:crew')!;
    // per_day_sen = roundHalfUp(2 × 1.5 × 2 × 6000, 2) = 18,000 × 1 day × 100%
    expect(reh.amount_sen).toBe(18000);
    expect(reh.components![0]!.per_day_sen).toBe(18000);
    expect(warnings).toHaveLength(0);
  });
});
