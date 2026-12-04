import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { JobSpec } from '../../domain/jobspec';

const cat = demoAVCatalogue;

// T1 — totals (TECH §5.10)
describe('T1 — totals', () => {
  const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });

  it('tax_lines: SST 6% Equipment RM2,100 + SST 8% Crew & Transport RM800', () => {
    expect(r.totals.tax_lines).toEqual([
      { label: 'SST 6% (Equipment)', rate_bps: 600, categories: ['equipment'], taxable_sen: 3500000, tax_sen: 210000 },
      { label: 'SST 8% (Crew & Transport)', rate_bps: 800, categories: ['crew', 'transport'], taxable_sen: 1000000, tax_sen: 80000 },
    ]);
  });

  it('tax 290,000 (RM2,900); taxable 4,500,000', () => {
    expect(r.totals.tax_sen).toBe(290000);
    expect(r.totals.taxable_sen).toBe(4500000);
  });

  it('total 4,790,000 (RM47,900)', () => {
    expect(r.totals.total_sen).toBe(4790000);
  });

  it('deposit 50% pre-SST subtotal = 2,250,000 (RM22,500)', () => {
    expect(r.totals.deposit_required_sen).toBe(2250000);
    expect(r.totals.deposit_rate_bps).toBe(5000);
    expect(r.totals.deposit_basis).toBe('subtotal');
  });

  it('amount paid 0, balance due = total', () => {
    expect(r.totals.amount_paid_sen).toBe(0);
    expect(r.totals.balance_due_sen).toBe(4790000);
    expect(r.totals.deposit_outstanding_sen).toBe(2250000);
  });

  it('unpriced empty, can_approve true', () => {
    expect(r.unpriced).toEqual([]);
    expect(r.can_approve).toBe(true);
  });

  it('margin 7193 bps (revenue 4,500,000, known cost 1,263,000), not below floor', () => {
    expect(r.margin!.revenue_sen).toBe(4500000);
    expect(r.margin!.cost_sen).toBe(1263000);
    expect(r.margin!.margin_bps).toBe(7193);
    expect(r.margin!.below_floor).toBe(false);
  });

  it('with payments [2,250,000]: paid, outstanding 0, balance 2,540,000 (RM25,400)', () => {
    const r2 = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
    expect(r2.totals.amount_paid_sen).toBe(2250000);
    expect(r2.totals.deposit_outstanding_sen).toBe(0);
    expect(r2.totals.balance_due_sen).toBe(2540000);
  });
});

// T7 — multi-day discount
describe('T7 — multi-day discount', () => {
  const spec = JobSpec.parse({
    schema_version: 1,
    title: 'multi-day',
    event_type: null,
    venue: null,
    show_dates: ['2027-01-08', '2027-01-09', '2027-01-10'],
    rehearsal_dates: [],
    pax: null,
    hours_per_day: null,
    flags: {},
    client_label: null,
    language: 'en',
    field_confidence: {},
    assumptions: [],
    next_line_seq: 3,
    lines: [
      lineReq('l1', 'LX-WASH', 10),
      lineReq('l2', 'CRW-AUDIO', 1),
    ],
  });

  it('3 days: wash 180,000 − 15% = 153,000; crew 240,000; subtotal 393,000', () => {
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const wash = r.lines.find((l) => l.key === 'LX-WASH')!;
    const crew = r.lines.find((l) => l.key === 'CRW-AUDIO')!;
    expect(wash.gross_sen).toBe(180000);
    expect(wash.discount_sen).toBe(27000);
    expect(wash.amount_sen).toBe(153000);
    expect(crew.gross_sen).toBe(240000);
    expect(crew.discount_sen).toBe(0); // crew: no discount
    expect(r.totals.subtotal_sen).toBe(393000);
    expect(r.totals.discount_total_sen).toBe(27000);
  });

  it('SST: equipment 153,000 × 6% = 9,180 + crew 240,000 × 8% = 19,200 → 28,380; total 421,380', () => {
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.tax_sen).toBe(28380);
    expect(r.totals.total_sen).toBe(421380);
    expect(r.totals.deposit_required_sen).toBe(196500); // 50% × 393,000
  });

  it('2 show days: wash 120,000 − 12,000 = 108,000; crew 160,000; subtotal 268,000', () => {
    const spec2 = { ...spec, show_dates: ['2027-01-08', '2027-01-09'] };
    const r = priceQuote({ spec: spec2, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.lines.find((l) => l.key === 'LX-WASH')!.amount_sen).toBe(108000);
    expect(r.lines.find((l) => l.key === 'CRW-AUDIO')!.amount_sen).toBe(160000);
    expect(r.totals.subtotal_sen).toBe(268000);
  });
});

// T8 — minimum charge + companion
describe('T8 — minimum charge', () => {
  it('HH 2 + RF-COORD = 80,000 → MIN 70,000 (equipment); subtotal 150,000; tax 9,000; total 159,000', () => {
    const spec = {
      ...MITEC_V1,
      lines: [lineReq('l1', 'MIC-WL-HH', 2)],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.lines.map((l) => l.key)).toContain('MIN');
    const min = r.lines.find((l) => l.key === 'MIN')!;
    expect(min.amount_sen).toBe(70000);
    expect(min.category).toBe('equipment');
    expect(r.totals.subtotal_sen).toBe(150000);
    expect(r.totals.tax_sen).toBe(9000); // all equipment 6%
    expect(r.totals.total_sen).toBe(159000);
    expect(r.warnings.some((w) => w.code === 'MIN_CHARGE_APPLIED')).toBe(true);
  });
});

// T9 — per_hour
describe('T9 — per_hour', () => {
  it('CRW-AUDIO 80,000 + CRW-OT 8 × 3h × 6,000 = 144,000 → subtotal 224,000, tax 17,920', () => {
    const spec = {
      ...MITEC_V1,
      lines: [lineReq('l1', 'CRW-AUDIO', 1), { ...lineReq('l2', 'CRW-OT', 8), hours: 3 }],
      next_line_seq: 3,
    };
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const ot = r.lines.find((l) => l.key === 'CRW-OT')!;
    expect(ot.amount_sen).toBe(144000);
    expect(ot.explanation).toBe('8 × 3 h × Crew overtime @ RM60.00/h');
    expect(r.totals.subtotal_sen).toBe(224000);
    expect(r.totals.tax_sen).toBe(17920); // all crew 8%
    expect(r.totals.total_sen).toBe(241920);
  });
});

// T12 — caterer 300 pax (v1)
describe('T12 — caterer 300 pax', () => {
  const KENDURI_V1 = JobSpec.parse({
    schema_version: 1,
    title: 'Kenduri kahwin, 300 tetamu',
    event_type: 'kenduri kahwin',
    venue: { label: 'Shah Alam', city: null },
    show_dates: ['2026-12-26'],
    rehearsal_dates: [],
    pax: 300,
    hours_per_day: null,
    flags: {},
    client_label: 'Client A',
    language: 'ms',
    field_confidence: {},
    assumptions: [],
    next_line_seq: 4,
    lines: [
      { ...lineReq('l1', 'DP-NM-A', null), free_text: 'nasi minyak ayam masak merah' },
      { ...lineReq('l2', 'DP-AIR', null), free_text: 'air sirap' },
      lineReq('l3', 'DP-KHEMAH', 1),
    ],
  });

  it('full v1: subtotal 739,000, tax 44,340, total 783,340, deposit 235,002', () => {
    const r = priceQuote({ spec: KENDURI_V1, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    const byKey = new Map(r.lines.map((l) => [l.key, l]));
    expect(byKey.get('DP-NM-A')!.amount_sen).toBe(495000); // 300 × 1,650 tier B
    expect(byKey.get('DP-AIR')!.amount_sen).toBe(45000); // 300 × 150
    expect(byKey.get('DP-SERVER')!.amount_sen).toBe(72000); // ceil(300/50)=6 × 12,000
    expect(byKey.get('DP-KHEMAH')!.amount_sen).toBe(85000);
    expect(byKey.get('DP-DELIVERY')!.amount_sen).toBe(15000);
    expect(byKey.get('SUR:weekend:food')!.amount_sen).toBe(27000); // 5% × food 540,000
    expect(r.totals.subtotal_sen).toBe(739000);
    // Every category 600 bps: one rate group
    expect(r.totals.tax_lines).toEqual([
      {
        label: 'SST 6% (Food & Service & Rental & Delivery)',
        rate_bps: 600,
        categories: ['food', 'service', 'rental', 'delivery'],
        taxable_sen: 739000,
        tax_sen: 44340,
      },
    ]);
    expect(r.totals.total_sen).toBe(783340);
    expect(r.totals.deposit_required_sen).toBe(235002); // 30% × total
    expect(r.totals.deposit_basis).toBe('total');
    expect(r.totals.balance_due_sen).toBe(783340);
  });
});

// T19 — not SST-registered
describe('T19 — not SST-registered', () => {
  it('sst_registered false: no tax lines, total = subtotal', () => {
    const rules = { ...demoAVRules, tax: { ...demoAVRules.tax!, sst_registered: false } };
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules, payments_sen: [] });
    expect(r.totals.sst_registered).toBe(false);
    expect(r.totals.tax_lines).toEqual([]);
    expect(r.totals.taxable_sen).toBe(0);
    expect(r.totals.tax_sen).toBe(0);
    expect(r.totals.total_sen).toBe(4500000);
    expect(r.totals.deposit_required_sen).toBe(2250000);
    expect(r.totals.balance_due_sen).toBe(4500000);
  });

  it('rules.tax = null: identical', () => {
    const rules = { ...demoAVRules, tax: null };
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules, payments_sen: [] });
    expect(r.totals.tax_sen).toBe(0);
    expect(r.totals.total_sen).toBe(4500000);
    expect(r.totals.deposit_required_sen).toBe(2250000);
  });
});

// T20 — per-rate-group rounding
describe('T20 — per-rate-group rounding', () => {
  it('25 sen equipment (6%) + 25 sen crew (8%) → tax 4 (not blended)', () => {
    // Synthetic catalogue: two items with tiny rates; minimum disabled so it
    // does not fire on the tiny amounts (spec scenario has no MIN line).
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-EQ': { ...cat.items['MIC-WL-HH']!, code: 'SYN-EQ', name: 'Synthetic equipment', category: 'equipment', rate_sen: 25, cost_sen: null, tier_basis: null, tiers: [], is_package: false, companions: [], presets: [] },
        'SYN-CR': { ...cat.items['CRW-AUDIO']!, code: 'SYN-CR', name: 'Synthetic crew', category: 'crew', rate_sen: 25, cost_sen: null, tier_basis: null, tiers: [], is_package: false, companions: [], ot_eligible: false },
      },
    };
    const synthRules = { ...demoAVRules, minimum: null };
    const spec = {
      ...MITEC_V1,
      lines: [lineReq('l1', 'SYN-EQ', 1), lineReq('l2', 'SYN-CR', 1)],
      next_line_seq: 3,
    };
    const r = priceQuote({ spec, catalogue: synthCat, rules: synthRules, payments_sen: [] });
    // equipment 25 × 6% = 1.5 → 2; crew 25 × 8% = 2.0 → 2; total tax 4
    expect(r.totals.tax_sen).toBe(4);
  });

  it('category rate 0: no tax line and excluded from taxable_sen', () => {
    const rules = {
      ...demoAVRules,
      tax: { ...demoAVRules.tax!, rate_bps_by_category: { equipment: 600, crew: 0, transport: 800 } },
      minimum: null,
    };
    const spec = {
      ...MITEC_V1,
      lines: [lineReq('l1', 'CRW-AUDIO', 1)], // crew only
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: cat, rules, payments_sen: [] });
    expect(r.totals.tax_lines).toEqual([]);
    expect(r.totals.taxable_sen).toBe(0);
    expect(r.totals.tax_sen).toBe(0);
  });
});

// ---- helper ----
function lineReq(id: string, item_ref: string, quantity: number | null) {
  return {
    id,
    item_ref,
    free_text: item_ref,
    quantity,
    size: null as null,
    preset_id: null as null,
    days: null as null,
    hours: null as number | null,
    pax: null as null,
    notes: null as null,
    confidence: 0.9,
    origin: 'extracted' as const,
  };
}
