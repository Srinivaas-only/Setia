import { describe, it, expect } from 'vitest';
import { applyOps } from '../apply-ops';
import { priceQuote } from '../pricing';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { ChangeOp } from '../../domain/ops';

const cat = demoAVCatalogue;

const op = (o: ChangeOp) => o;

// T5 — change order v2 (the PRD story)
describe('T5 — applyOps change order', () => {
  const ops: ChangeOp[] = [
    op({ op: 'remove_line', target: { line_id: 'l6' }, evidence: 'Cancel the 4 follow spots', confidence: 0.95 }),
    op({ op: 'set_rehearsal', count: 2, dates: null, evidence: 'tambah 2 hari rehearsal before show', confidence: 0.9 }),
    op({
      op: 'add_line',
      line: {
        item_ref: 'TRN-3T',
        free_text: '3-ton lorry on standby',
        quantity: 1,
        size: null,
        preset_id: null,
        days: null,
        hours: null,
        pax: null,
        notes: null,
        confidence: 0.95,
      },
      evidence: 'we need one 3-ton lorry on standby',
      confidence: 0.95,
    }),
  ];

  it('applies all three ops, re-places rehearsal before show', () => {
    const { spec, applied, rejected } = applyOps(MITEC_V1, ops, cat, demoAVRules);
    expect(applied).toHaveLength(3);
    expect(rejected).toHaveLength(0);
    expect(spec.rehearsal_dates).toEqual(['2026-12-12', '2026-12-13']);
    expect(spec.assumptions).toContain('Rehearsal on 12–13 Dec 2026 (days before show)');
    expect(spec.lines.find((l) => l.id === 'l6')).toBeUndefined();
    expect(spec.lines.find((l) => l.item_ref === 'TRN-3T')).toBeDefined();
    expect(spec.lines.find((l) => l.item_ref === 'TRN-3T')!.id).toBe('l7');
    expect(spec.lines.find((l) => l.item_ref === 'TRN-3T')!.origin).toBe('change');
  });

  it('v2 pricing: LX-FS and CRW-FS gone; TRN-3T 80,000; REH lines; total 8,529,000; balance 6,279,000', () => {
    const { spec } = applyOps(MITEC_V1, ops, cat, demoAVRules);
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
    const byKey = new Map(r.lines.map((l) => [l.key, l]));

    expect(byKey.get('LX-FS')).toBeUndefined();
    expect(byKey.get('CRW-FS')).toBeUndefined();
    expect(byKey.get('TRN-3T')!.amount_sen).toBe(80000); // 1 × 80,000 × 1 day; transport: no rehearsal

    // REH:equipment = 50% × 2 days of per-day equipment = 2,830,000
    expect(byKey.get('REH:equipment')!.amount_sen).toBe(2830000);
    // REH:crew = 100% × 2 days of eligible crew = 960,000 (CRW-HAND not rehearsal_applicable)
    expect(byKey.get('REH:crew')!.amount_sen).toBe(960000);

    // Category sums: equipment 6,090,000; crew 1,640,000; transport 280,000
    const sum = (c: string) => r.lines.filter((l) => l.category === c).reduce((a, l) => a + l.amount_sen, 0);
    expect(sum('equipment')).toBe(6090000);
    expect(sum('crew')).toBe(1640000);
    expect(sum('transport')).toBe(280000);

    expect(r.totals.subtotal_sen).toBe(8010000);
    expect(r.totals.tax_sen).toBe(519000); // 6,090,000×6% = 365,400 + 1,920,000×8% = 153,600
    expect(r.totals.total_sen).toBe(8529000);
    expect(r.totals.deposit_required_sen).toBe(4005000); // 50% × 8,010,000
    expect(r.totals.amount_paid_sen).toBe(2250000);
    expect(r.totals.deposit_outstanding_sen).toBe(1755000);
    expect(r.totals.balance_due_sen).toBe(6279000); // RM62,790.00
  });
});

// T13 — set_pax 350
describe('T13 — set_pax', () => {
  const KENDURI_V1 = {
    schema_version: 1 as const,
    title: 'Kenduri',
    event_type: null,
    venue: null,
    show_dates: ['2026-12-26'],
    rehearsal_dates: [],
    pax: 300,
    hours_per_day: null,
    flags: {},
    client_label: null,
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

  it('set_pax 350 re-prices: total 896,230, balance 661,228', () => {
    const { spec, rejected } = applyOps(KENDURI_V1, [
      op({ op: 'set_pax', pax: 350, evidence: 'naik jadi 350', confidence: 0.95 }),
    ], demoDapurCatalogue, demoDapurRules);
    expect(rejected).toHaveLength(0);
    const r = priceQuote({ spec, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [235002] });
    const byKey = new Map(r.lines.map((l) => [l.key, l]));
    expect(byKey.get('DP-NM-A')!.amount_sen).toBe(577500); // 350 × 1,650
    expect(byKey.get('DP-AIR')!.amount_sen).toBe(52500);
    expect(byKey.get('DP-SERVER')!.amount_sen).toBe(84000); // 7 × 12,000
    expect(byKey.get('SUR:weekend:food')!.amount_sen).toBe(31500); // 5% × 630,000
    expect(r.totals.subtotal_sen).toBe(845500);
    expect(r.totals.tax_sen).toBe(50730);
    expect(r.totals.total_sen).toBe(896230);
    expect(r.totals.deposit_required_sen).toBe(268869);
    expect(r.totals.deposit_outstanding_sen).toBe(33867);
    expect(r.totals.balance_due_sen).toBe(661228);
  });
});

// T17 — date move re-places auto rehearsal
describe('T17 — date move re-places rehearsal', () => {
  it('v2 + set_show_dates 19 Dec → rehearsal 17–18 Dec', () => {
    const ops: ChangeOp[] = [
      op({ op: 'remove_line', target: { line_id: 'l6' }, evidence: '', confidence: 1 }),
      op({ op: 'set_rehearsal', count: 2, dates: null, evidence: '', confidence: 1 }),
      op({
        op: 'add_line',
        line: { item_ref: 'TRN-3T', free_text: 'lorry', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: '',
        confidence: 1,
      }),
      op({ op: 'set_show_dates', dates: ['2026-12-19'], evidence: 'tukar ke Sabtu 19 Dec', confidence: 0.9 }),
    ];
    const { spec } = applyOps(MITEC_V1, ops, cat, demoAVRules);
    expect(spec.show_dates).toEqual(['2026-12-19']);
    expect(spec.rehearsal_dates).toEqual(['2026-12-17', '2026-12-18']); // Thu–Fri before Sat
    const r = priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.totals.total_sen).toBe(8529000); // unchanged (no weekday surcharge in AV)
  });
});

// Rejection semantics (§5.8)
describe('applyOps rejections', () => {
  it('add_line with duplicate item_ref rejected DUPLICATE_ITEM', () => {
    const { spec, rejected } = applyOps(MITEC_V1, [
      op({
        op: 'add_line',
        line: { item_ref: 'MIC-WL-HH', free_text: 'another 2 mics', quantity: 2, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: 'add 2 more',
        confidence: 1,
      }),
    ], cat, demoAVRules);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBe('DUPLICATE_ITEM');
    expect(spec.lines).toHaveLength(6); // unchanged
  });

  it('remove_line of companion-only item rejected COMPANION_ONLY', () => {
    const { rejected } = applyOps(MITEC_V1, [
      op({ op: 'remove_line', target: { item_ref: 'CRW-FS' }, evidence: '', confidence: 1 }),
    ], cat, demoAVRules);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBe('COMPANION_ONLY');
  });

  it('remove_line by item_ref removes all lines with that code', () => {
    const spec2 = {
      ...MITEC_V1,
      lines: [
        ...MITEC_V1.lines,
        { id: 'l7', item_ref: 'MIC-WL-HH', free_text: 'extra', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'owner' as const },
      ],
      next_line_seq: 8,
    };
    const { spec } = applyOps(spec2, [
      op({ op: 'remove_line', target: { item_ref: 'MIC-WL-HH' }, evidence: '', confidence: 1 }),
    ], cat, demoAVRules);
    expect(spec.lines.filter((l) => l.item_ref === 'MIC-WL-HH')).toHaveLength(0);
  });

  it('set_rehearsal with explicit dates used as-is (validated disjoint)', () => {
    const { spec } = applyOps(MITEC_V1, [
      op({ op: 'set_rehearsal', count: 1, dates: ['2026-12-10'], evidence: '', confidence: 1 }),
    ], cat, demoAVRules);
    expect(spec.rehearsal_dates).toEqual(['2026-12-10']);
  });

  it('set_rehearsal dates overlapping show dates rejected', () => {
    const { rejected } = applyOps(MITEC_V1, [
      op({ op: 'set_rehearsal', count: 1, dates: ['2026-12-14'], evidence: '', confidence: 1 }),
    ], cat, demoAVRules);
    expect(rejected.some((r) => r.reason === 'REHEARSAL_OVERLAPS_SHOW')).toBe(true);
  });
});
