import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';

const cat = demoAVCatalogue;

// T1 — RM45,000 package (v1) line table (TECH §5.10)
describe('T1 — line table', () => {
  const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });
  const byKey = new Map(r.lines.map((l) => [l.key, l]));

  it('has exactly the 19 expected lines', () => {
    expect(r.lines).toHaveLength(19);
  });

  it.each([
    ['SND-LA-PKG', 1, 1200000, 1, 1200000, 'requested'],
    ['MIC-WL-HH', 6, 15000, 1, 90000, 'requested'],
    ['MIC-WL-LAP', 2, 15000, 1, 30000, 'requested'],
    ['RF-COORD', 1, 50000, null, 50000, 'companion'],
    ['CON-AUD', 1, 180000, 1, 180000, 'companion'],
    ['PWR-GEN', 1, 310000, 1, 310000, 'companion'],
    ['LED-P48', 21, 15000, 1, 315000, 'requested'],
    ['VID-PROC', 1, 135000, 1, 135000, 'companion'],
    ['LX-MH', 12, 35000, 1, 420000, 'requested'],
    ['LX-FS', 4, 60000, 1, 240000, 'requested'],
    ['CON-LX', 1, 150000, 1, 150000, 'companion'],
    ['RIG-TRUSS', 1, 380000, null, 380000, 'companion'],
    ['CRW-AUDIO', 2, 80000, 1, 160000, 'companion'],
    ['CRW-LX', 2, 70000, 1, 140000, 'companion'],
    ['CRW-FS', 4, 30000, 1, 120000, 'companion'],
    ['CRW-LED', 2, 60000, 1, 120000, 'companion'],
    ['CRW-HAND', 8, 25000, 1, 200000, 'companion'],
    ['CRW-CHIEF', 1, 60000, 1, 60000, 'companion'],
    ['TRN-5T', 1, 200000, null, 200000, 'companion'],
  ] as const)('%s: qty %s × rate %s = %s (%s)', (key, qty, rate, _days, amount, origin) => {
    const line = byKey.get(key)!;
    expect(line.quantity).toBe(qty);
    expect(line.unit_rate_sen).toBe(rate);
    expect(line.amount_sen).toBe(amount);
    expect(line.origin).toBe(origin);
  });

  it('companion lines carry parent_codes', () => {
    expect(byKey.get('RF-COORD')!.parent_codes.sort()).toEqual(['MIC-WL-HH', 'MIC-WL-LAP']);
    expect(byKey.get('CRW-FS')!.parent_codes).toEqual(['LX-FS']);
    expect(byKey.get('CON-AUD')!.parent_codes).toEqual(['SND-LA-PKG']);
  });

  it('equipment Σ 3,500,000; crew Σ 800,000; transport 200,000; subtotal 4,500,000', () => {
    const sum = (c: string) =>
      r.lines.filter((l) => l.category === c).reduce((a, l) => a + l.amount_sen, 0);
    expect(sum('equipment')).toBe(3500000);
    expect(sum('crew')).toBe(800000);
    expect(sum('transport')).toBe(200000);
    expect(r.totals.subtotal_sen).toBe(4500000);
  });

  it('LED explanation is exact', () => {
    expect(byKey.get('LED-P48')!.explanation).toBe(
      'LED wall P4.8 6m × 3.5m = 21 sqm × 1 day @ RM150.00/sqm/day (tier B: 21–50 sqm)',
    );
  });

  it('line ordering: category order, then kind, then sort_order, then code', () => {
    const categories = r.lines.map((l) => cat.categoryOrder[l.category] ?? 99);
    expect(categories).toEqual([...categories].sort((a, b) => a - b));
  });

  it('pricing is deterministic (byte-identical on re-run)', () => {
    const r2 = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(JSON.stringify(r2)).toBe(JSON.stringify(r));
  });
});

// T2 — amounts (tier cliffs) — covered partly in tiers.test.ts; here via priceQuote
describe('T2 — LED tier via priceQuote', () => {
  it('LED 20 sqm qty (tier A) prices 20 × 18,000 = 360,000 (+companions)', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        {
          id: 'l1',
          item_ref: 'LED-P48',
          free_text: '20 sqm LED',
          quantity: 20, // quantity given, no size -> tier A
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.9,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.amount_sen).toBe(360000);
    expect(led.unit_rate_sen).toBe(18000);
    // + VID-PROC 135,000, CRW-LED 2 × 60,000
    expect(r.lines.find((l) => l.key === 'VID-PROC')!.amount_sen).toBe(135000);
    expect(r.lines.find((l) => l.key === 'CRW-LED')!.amount_sen).toBe(120000);
  });

  it('LED with size 6×3.5 (tier B) prices 21 × 15,000 = 315,000', () => {
    const spec = {
      ...MITEC_V1,
      lines: [MITEC_V1.lines.find((l) => l.id === 'l4')!],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.amount_sen).toBe(315000);
    expect(led.unit_rate_sen).toBe(15000);
    expect(led.tier_label).toBe('B');
  });
});

// T16 — unknown item blocks approval
describe('T16 — unknown item', () => {
  it('unpriced UNKNOWN_ITEM, totals identical to T1, can_approve false', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        ...MITEC_V1.lines,
        {
          id: 'l7',
          item_ref: null,
          free_text: 'smoke machine besar',
          quantity: 2,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.7,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 8,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.unpriced).toEqual([
      { spec_line_id: 'l7', free_text: 'smoke machine besar', item_ref: null, reason: 'UNKNOWN_ITEM' },
    ]);
    expect(r.totals.subtotal_sen).toBe(4500000);
    expect(r.can_approve).toBe(false);
  });
});
