/**
 * golden.test.ts — T1–T20 end-to-end from fixtures (TECH §5.10, B24).
 * Every story of the PRD, priced from the exact demo data.
 */

import { describe, it, expect } from 'vitest';
import {
  priceQuote,
  applyOps,
  checkCapacity,
  diffQuotes,
  selectTier,
  formatRM,
  applyBps,
} from '../index';
import { demoAVCatalogue as cat, demoAVRules, demoAVInventory, demoAVAllocations } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules, demoDapurInventory, demoDapurAllocations } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { ChangeOp } from '../../domain/ops';
import { ENGINE_VERSION } from '../version';

const KENDURI_V1 = {
  schema_version: 1 as const,
  title: 'Kenduri kahwin, 300 tetamu',
  event_type: 'kenduri kahwin',
  venue: { label: 'Shah Alam', city: null },
  show_dates: ['2026-12-26'],
  rehearsal_dates: [],
  pax: 300,
  hours_per_day: null,
  flags: {},
  client_label: 'Client A',
  language: 'ms' as const,
  field_confidence: {},
  assumptions: [],
  next_line_seq: 4,
  lines: [
    { id: 'l1', item_ref: 'DP-NM-A', free_text: 'nasi minyak', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
    { id: 'l2', item_ref: 'DP-AIR', free_text: 'air', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
    { id: 'l3', item_ref: 'DP-KHEMAH', free_text: 'khemah', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
  ],
};

const S4_OPS: ChangeOp[] = [
  { op: 'remove_line', target: { line_id: 'l6' }, evidence: 'Cancel the 4 follow spots', confidence: 0.95 },
  { op: 'set_rehearsal', count: 2, dates: null, evidence: 'tambah 2 hari rehearsal', confidence: 0.9 },
  {
    op: 'add_line',
    line: { item_ref: 'TRN-3T', free_text: '3-ton lorry on standby', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.95 },
    evidence: '3-ton lorry',
    confidence: 0.95,
  },
];

describe('golden suite T1–T20 (engine v' + ENGINE_VERSION + ')', () => {
  it('T1: RM45,000 package v1 — full totals', () => {
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.subtotal_sen).toBe(4500000);
    expect(r.totals.tax_sen).toBe(290000);
    expect(r.totals.total_sen).toBe(4790000);
    expect(r.totals.deposit_required_sen).toBe(2250000);
    expect(r.lines).toHaveLength(19);
    expect(r.can_approve).toBe(true);
    expect(formatRM(r.totals.total_sen)).toBe('RM47,900.00');
  });

  it('T2: LED tier cliff', () => {
    expect(selectTier(cat.items['LED-P48']!, 20).tier?.label).toBe('A');
    expect(selectTier(cat.items['LED-P48']!, 21).tier?.label).toBe('B');
    expect(selectTier(cat.items['LED-P48']!, 51).tier?.label).toBe('C');
    expect(selectTier(cat.items['LED-P48']!, 0).warning?.code).toBe('BELOW_TIER_MIN');
  });

  it('T3: pax tier for package', () => {
    expect(selectTier(cat.items['SND-LA-PKG']!, 1500).tier?.label).toBe('C');
    expect(selectTier(cat.items['SND-LA-PKG']!, 2500).tier?.label).toBe('D');
    expect(selectTier(cat.items['SND-LA-PKG']!, 300).tier?.label).toBe('A');
    expect(selectTier(cat.items['SND-LA-PKG']!, 301).tier?.label).toBe('B');
  });

  it('T5: change order v2 with payment', () => {
    const { spec } = applyOps(MITEC_V1, S4_OPS, cat, demoAVRules);
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
    expect(r.totals.total_sen).toBe(8529000);
    expect(r.totals.balance_due_sen).toBe(6279000);
    expect(formatRM(r.totals.balance_due_sen)).toBe('RM62,790.00');
  });

  it('T6: diff v1 → v2 reconciles', () => {
    const r1 = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
    const { spec } = applyOps(MITEC_V1, S4_OPS, cat, demoAVRules);
    const r2 = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
    const d = diffQuotes(r1, r2);
    const sumDeltas = d.lines.reduce((a, l) => a + l.amount_delta_sen, 0);
    expect(sumDeltas).toBe(d.totals.subtotal_sen!.delta);
    expect(sumDeltas + d.totals.tax_sen!.delta).toBe(d.totals.total_sen!.delta);
    expect(d.summary).toContain('balance due +RM37,390.00');
  });

  it('T7: multi-day discount', () => {
    const spec = {
      ...MITEC_V1,
      show_dates: ['2027-01-08', '2027-01-09', '2027-01-10'],
      lines: [
        { id: 'l1', item_ref: 'LX-WASH', free_text: 'wash', quantity: 10, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
        { id: 'l2', item_ref: 'CRW-AUDIO', free_text: 'engineer', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 3,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.subtotal_sen).toBe(393000);
    expect(r.totals.total_sen).toBe(421380);
  });

  it('T8: minimum charge', () => {
    const spec = {
      ...MITEC_V1,
      lines: [{ id: 'l1', item_ref: 'MIC-WL-HH', free_text: 'mics', quantity: 2, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const }],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(159000);
  });

  it('T9: per_hour overtime line', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        { id: 'l1', item_ref: 'CRW-AUDIO', free_text: 'engineer', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
        { id: 'l2', item_ref: 'CRW-OT', free_text: 'OT', quantity: 8, size: null, preset_id: null, days: null, hours: 3, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 3,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(241920);
  });

  it('T10: clash 12 of 16 moving lights on 19 Dec', () => {
    const { spec } = applyOps(MITEC_V1, [{ op: 'set_show_dates', dates: ['2026-12-19'], evidence: '', confidence: 1 } as ChangeOp], cat, demoAVRules);
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: demoAVAllocations });
    expect(report.has_clash).toBe(true);
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.message).toBe(
      'This job needs 12 × Moving head; 12 of 16 are booked (KLCC corporate gala (Client K)) on 19 Dec 2026, so only 4 are free. Sub-rent 8? Est. cost RM1,440.00.',
    );
  });

  it('T11: no clash on original date, tight during rehearsal', () => {
    const { spec } = applyOps(MITEC_V1, S4_OPS, cat, demoAVRules);
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: demoAVAllocations });
    expect(report.has_clash).toBe(false);
    expect(report.rows.some((row) => row.status === 'tight')).toBe(true);
  });

  it('T12: caterer 300 pax v1', () => {
    const r = priceQuote({ spec: KENDURI_V1, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(783340);
    expect(r.totals.deposit_required_sen).toBe(235002);
    expect(formatRM(r.totals.total_sen)).toBe('RM7,833.40');
  });

  it('T13: caterer change 300 → 350 pax', () => {
    const { spec } = applyOps(KENDURI_V1, [{ op: 'set_pax', pax: 350, evidence: '', confidence: 1 } as ChangeOp], demoDapurCatalogue, demoDapurRules);
    const r = priceQuote({ spec, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [235002] });
    expect(r.totals.total_sen).toBe(896230);
    expect(r.totals.balance_due_sen).toBe(661228);
    expect(formatRM(r.totals.total_sen)).toBe('RM8,962.30');
  });

  it('T14: margin guardrail + uncharged overtime', () => {
    const spec = {
      ...MITEC_V1,
      hours_per_day: 14,
      lines: [{ id: 'l1', item_ref: 'CRW-AUDIO', free_text: 'engineer', quantity: 2, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const }],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.margin!.message).toBe(
      "This quote's margin is 8.8%, below your usual 25%. Crew overtime isn't charged (8 crew-hours, about RM480.00).",
    );
  });

  it('T15: rounding primitives', () => {
    expect(applyBps(25, 600)).toBe(2);
    expect(applyBps(12345, 800)).toBe(988);
    expect(applyBps(783340, 3000)).toBe(235002);
    expect(applyBps(-25, 600)).toBe(-2);
    expect(formatRM(4500000)).toBe('RM45,000.00');
    expect(formatRM(-150)).toBe('-RM1.50');
  });

  it('T16: unknown item blocks approval', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        ...MITEC_V1.lines,
        { id: 'l7', item_ref: null, free_text: 'smoke machine besar', quantity: 2, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.7, origin: 'extracted' as const },
      ],
      next_line_seq: 8,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.can_approve).toBe(false);
    expect(r.unpriced[0]!.reason).toBe('UNKNOWN_ITEM');
  });

  it('T17: date move re-places auto rehearsal', () => {
    const { spec } = applyOps(MITEC_V1, [
      ...S4_OPS,
      { op: 'set_show_dates', dates: ['2026-12-19'], evidence: '', confidence: 1 } as ChangeOp,
    ], cat, demoAVRules);
    expect(spec.rehearsal_dates).toEqual(['2026-12-17', '2026-12-18']);
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(8529000);
  });

  it('T18: diff unchanged', () => {
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const d = diffQuotes(r, r);
    expect(d.summary).toBe('No changes');
    expect(d.lines).toEqual([]);
  });

  it('T19: not SST-registered', () => {
    const rules = { ...demoAVRules, tax: { ...demoAVRules.tax!, sst_registered: false } };
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(4500000);
    expect(r.totals.tax_sen).toBe(0);
  });

  it('T20: per-rate-group rounding', () => {
    // equipment 25 × 6% = 1.5 → 2; crew 25 × 8% = 2 → 2
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-EQ': { ...cat.items['MIC-WL-HH']!, code: 'SYN-EQ', category: 'equipment', rate_sen: 25, cost_sen: null, tier_basis: null, tiers: [], companions: [], presets: [] },
        'SYN-CR': { ...cat.items['CRW-AUDIO']!, code: 'SYN-CR', category: 'crew', rate_sen: 25, cost_sen: null, tier_basis: null, tiers: [], companions: [], presets: [], ot_eligible: false },
      },
    };
    const spec = {
      ...MITEC_V1,
      lines: [
        { id: 'l1', item_ref: 'SYN-EQ', free_text: '', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
        { id: 'l2', item_ref: 'SYN-CR', free_text: '', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 3,
    };
    const rules = { ...demoAVRules, minimum: null };
    const r = priceQuote({ spec, catalogue: synthCat, rules, payments_sen: [] });
    expect(r.totals.tax_sen).toBe(4);
  });
});
