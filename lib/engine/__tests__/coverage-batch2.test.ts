/**
 * coverage-batch2.test.ts — second batch of targeted branch tests (B24).
 * Same discipline: hand-computed values from the fixtures.
 */

import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { applyOps } from '../apply-ops';
import { diffQuotes } from '../diff';
import { checkCapacity } from '../capacity';
import { findAmbiguities } from '../ambiguities';
import { addDays } from '../dates';
import { demoAVCatalogue, demoAVRules, demoAVInventory } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules, demoDapurInventory } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { VerticalConfig } from '../../domain/vertical-config';
import type { JobSpec, Prematch } from '../../domain/jobspec';
import type { ChangeOp } from '../../domain/ops';

const cat = demoAVCatalogue;

function spec(lines: JobSpec['lines'], extra: Partial<JobSpec> = {}): JobSpec {
  return {
    ...MITEC_V1,
    lines,
    next_line_seq: lines.length + 1,
    ...extra,
  } as JobSpec;
}

function line(id: string, item_ref: string | null, over: Partial<JobSpec['lines'][number]> = {}) {
  return {
    id,
    item_ref,
    free_text: '',
    quantity: null,
    size: null,
    preset_id: null,
    days: null,
    hours: null,
    pax: null,
    notes: null,
    confidence: 0.9,
    origin: 'extracted' as const,
    ...over,
  };
}

const noMinRules = { ...demoAVRules, minimum: null };
const noMinDapurRules = { ...demoDapurRules, minimum: null };

// ---- dates: calendar-invalid input (NaN Date.parse path) ----
describe('dates — invalid calendar dates', () => {
  it('ISO-format but calendar-invalid dates throw', () => {
    // '2026-13-01' matches the §4.1 format regex but Date.parse gives NaN
    expect(() => addDays('2026-13-01', 1)).toThrow(/Invalid ISO date/);
    expect(() => addDays('2026-00-10', 1)).toThrow(/Invalid ISO date/);
  });
});

// ---- rules: OVERPAID warning (step 15) ----
describe('rules — OVERPAID warning', () => {
  it('payments exceeding total warn OVERPAID and balance goes negative', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]), // 15,000 + RF-COORD 50,000
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [1000000],
    });
    expect(r.totals.amount_paid_sen).toBe(1000000);
    expect(r.totals.balance_due_sen).toBeLessThan(0);
    const overpaid = r.warnings.find((w) => w.code === 'OVERPAID')!;
    expect(overpaid.severity).toBe('warn');
    expect(overpaid.message).toBe('More has been paid than the total.');
    expect(overpaid.message_ms).toBe('Jumlah bayaran melebihi jumlah keseluruhan.');
  });
});

// ---- apply-ops: rehearsal assumption date formats ----
describe('apply-ops — rehearsal assumption formats', () => {
  it('single rehearsal day formats as "D Mon YYYY"', () => {
    const { spec: s1 } = applyOps(
      MITEC_V1,
      [{ op: 'set_rehearsal', count: 1, dates: null, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    // 2026-12-14 minus 1 day = 2026-12-13
    expect(s1.assumptions).toContain('Rehearsal on 13 Dec 2026 (days before show)');
  });

  it('rehearsal across a month boundary formats "D Mon–D Mon YYYY"', () => {
    const ops: ChangeOp[] = [
      { op: 'set_show_dates', dates: ['2027-01-02'], evidence: '', confidence: 1 },
      { op: 'set_rehearsal', count: 2, dates: null, evidence: '', confidence: 1 },
    ];
    const { spec: s2 } = applyOps(MITEC_V1, ops, cat, demoAVRules);
    // 2 days before 2027-01-02 = 2026-12-31 and 2027-01-01 (year boundary)
    expect(s2.rehearsal_dates).toEqual(['2026-12-31', '2027-01-01']);
    expect(s2.assumptions).toContain('Rehearsal on 31 Dec–1 Jan 2027 (days before show)');
  });
});

// ---- pricing: tier_basis days + pax fallbacks ----
describe('pricing — tier-basis days', () => {
  it('tier_basis days selects the tier by line days', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-DAYTIER': {
          ...cat.items['MIC-WL-HH']!,
          code: 'SYN-DAYTIER',
          name: 'Day-tier item',
          tier_basis: 'days' as const,
          tiers: [
            { label: 'S', min: 1, max: 2, rate_sen: 20000, cost_sen: 5000 },
            { label: 'L', min: 3, max: null, rate_sen: 15000, cost_sen: 4000 },
          ],
          companions: [],
        },
      },
    };
    const s2 = spec([line('l1', 'SYN-DAYTIER', { quantity: 1, days: 2 })], {
      show_dates: ['2026-12-14', '2026-12-15'],
    });
    const r = priceQuote({ spec: s2, catalogue: synthCat, rules: noMinRules, payments_sen: [] });
    const t = r.lines.find((l) => l.key === 'SYN-DAYTIER')!;
    expect(t.tier_label).toBe('S');
    expect(t.gross_sen).toBe(1 * 2 * 20000);
    // multi-day discount 10% (2 days, equipment) → 40,000 − 4,000
    expect(t.amount_sen).toBe(36000);

    const s3 = spec([line('l1', 'SYN-DAYTIER', { quantity: 1, days: 4 })], {
      show_dates: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
    });
    const r3 = priceQuote({ spec: s3, catalogue: synthCat, rules: noMinRules, payments_sen: [] });
    const t3 = r3.lines.find((l) => l.key === 'SYN-DAYTIER')!;
    expect(t3.tier_label).toBe('L');
    // 60,000 − 15% (4 days) = 51,000
    expect(t3.amount_sen).toBe(51000);
  });
});

// ---- explain: template fallbacks ----
describe('explain — template fallbacks', () => {
  it('per_day sqm item with NO size uses the plain per_day template', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { quantity: 20 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.explanation).toBe('20 × LED wall P4.8 × 1 day @ RM180.00/day');
  });

  it('per_day package without pax-tier uses the generic per_day template', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'VID-PROJ', { quantity: 1 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const proj = r.lines.find((l) => l.key === 'VID-PROJ')!;
    expect(proj.explanation).toBe('1 × Projector 6K lumens + 120" screen × 1 day @ RM900.00/day');
  });

  it('per_pax item with null pax falls back to quantity in the template', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-AIR', { quantity: 7 })], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const air = r.lines.find((l) => l.key === 'DP-AIR')!;
    expect(air.explanation).toBe('7 pax × Air sirap bandung / teh o ais @ RM1.50/pax');
  });

  it('companion per_unit line explanation appends the parent suffix', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-FS', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const fsOp = r.lines.find((l) => l.key === 'CRW-FS')!;
    expect(fsOp.explanation).toBe('2 × Follow-spot operator × 1 day @ RM300.00/day — added with LX-FS');
  });

  it('multi-day discount suffix appears on discounted lines', () => {
    const s = spec(
      [line('l1', 'LX-WASH', { quantity: 10 })],
      { show_dates: ['2027-01-08', '2027-01-09', '2027-01-10'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const wash = r.lines.find((l) => l.key === 'LX-WASH')!;
    expect(wash.explanation).toBe(
      '10 × LED wash / par light × 3 days @ RM60.00/day − 15% multi-day discount (3 days) = RM1,530.00',
    );
  });

  it('rehearsal, surcharge and minimum explanations match §5.4 templates', () => {
    const kenduri = spec(
      [line('l1', 'DP-NM-A', { pax: 300 }), line('l2', 'DP-KHEMAH', { quantity: 1 })],
      { show_dates: ['2026-12-26'], pax: 300 },
    );
    const r = priceQuote({ spec: kenduri, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    const sur = r.lines.find((l) => l.key === 'SUR:weekend:food')!;
    expect(sur.explanation).toBe('Weekend surcharge: 5% of food RM4,950.00');

    const tiny = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 2 })]),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const min = tiny.lines.find((l) => l.key === 'MIN')!;
    expect(min.explanation).toBe('Minimum charge RM1,500.00; job value RM800.00');
    expect(min.explanation_ms).toBe('Caj minimum RM1,500.00; nilai kerja RM800.00');

    const reh = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { rehearsal_dates: ['2026-12-13'] }),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const rehLine = reh.lines.find((l) => l.key === 'REH:equipment')!;
    expect(rehLine.explanation).toBe('Rehearsal equipment: 1 day(s) × 50% of per-day rates = RM75.00');
    expect(rehLine.explanation_ms).toBe('Raptai equipment: 1 hari × 50% daripada kadar harian = RM75.00');
  });

  it('sqm tier C (unbounded top) suffix prints "51+ sqm"', () => {
    // 11 × 5 = 55 sqm → tier C
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { size: { width_m: 11, height_m: 5 } })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.explanation).toBe(
      'LED wall P4.8 11m × 5m = 55 sqm × 1 day @ RM130.00/sqm/day (tier C: 51+ sqm)',
    );
  });
});

// ---- companions: qty/ratio defaults ----
describe('companions — qty and ratio defaults', () => {
  it('per_unit companion with qty omitted defaults 1 × parent quantity', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'MIC-UNITNOQ': {
          ...cat.items['MIC-WL-HH']!,
          code: 'MIC-UNITNOQ',
          companions: [{ code: 'CRW-FS', mode: 'per_unit' as const }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-UNITNOQ', { quantity: 3 })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const fsOp = r.lines.find((l) => l.key === 'CRW-FS')!;
    expect(fsOp.quantity).toBe(3);
  });

  it('per_pax companion ratio omitted defaults 1', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'MIC-PAXNOQ': {
          ...cat.items['MIC-WL-HH']!,
          code: 'MIC-PAXNOQ',
          companions: [{ code: 'CRW-FS', mode: 'per_pax' as const }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-PAXNOQ', { quantity: 1 })], { pax: 7 }),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const fsOp = r.lines.find((l) => l.key === 'CRW-FS')!;
    expect(fsOp.quantity).toBe(7);
  });

  it('companion lines carry null hours', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'SND-LA-PKG')]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const audio = r.lines.find((l) => l.key === 'CRW-AUDIO')!;
    expect(audio.hours).toBeNull();
    expect(r.lines.filter((l) => l.origin === 'companion')).toHaveLength(6);
  });
});

// ---- ambiguities: remaining option branches ----
const avConfigParsedLike = {
  vertical_label: 'live event AV production',
  labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
  categories: [
    { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
    { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
    { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
  ],
  required_fields: ['show_dates'],
  extraction_hints: ['PA = sound system'],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'before_show',
  pdf: { show_explanations: true, language: 'en', terms: [] },
  baseline: null,
};

const avConfig = VerticalConfig.parse({
  vertical_label: 'live event AV production',
  labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
  categories: [
    { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
    { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
    { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
  ],
  required_fields: ['show_dates'],
  extraction_hints: ['PA = sound system'],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'before_show',
  pdf: { show_explanations: true, language: 'en', terms: [] },
  baseline: null,
});

describe('ambiguities — remaining option branches', () => {
  it('MISSING_SIZE line with preset_id set does not re-ask', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'LED-P48', { preset_id: 'std' })]),
      cat,
      avConfig,
      [],
    );
    expect(amb.some((a) => a.code === 'MISSING_SIZE')).toBe(false);
  });

  it('sqm line with quantity given does not ask MISSING_SIZE', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'LED-P48', { quantity: 20 })]),
      cat,
      avConfig,
      [],
    );
    expect(amb.some((a) => a.code === 'MISSING_SIZE')).toBe(false);
  });

  it('MISSING_QUANTITY with preset quantities uses the preset list', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-PRESETQ': {
          ...cat.items['MIC-WL-HH']!,
          code: 'SYN-PRESETQ',
          presets: [
            { id: 'a', label: 'Small', quantity: 4 },
            { id: 'b', label: 'Big', quantity: 12 },
          ],
          companions: [],
        },
      },
    };
    const amb = findAmbiguities(
      spec([line('l1', 'SYN-PRESETQ', { quantity: null })]),
      synthCat,
      avConfig,
      [],
    );
    const missing = amb.find((a) => a.code === 'MISSING_QUANTITY')!;
    expect(missing.candidate_options.map((o) => o.label)).toEqual(['4', '12']);
  });

  it('item missing from the catalogue in a spec line is skipped for MISSING_SIZE', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'GHOST-ITEM', { quantity: 1 })]),
      cat,
      avConfig,
      [],
    );
    expect(amb.some((a) => a.field_path === 'lines[l1].size')).toBe(false);
  });

  it('UNKNOWN_ITEM with a prematch code missing from the catalogue is dropped', () => {
    const prematches: Prematch[] = [
      { phrase: 'thing', code: 'GHOST-ITEM', alias: 'thing', score: 0.9, span: [0, 5] },
      { phrase: 'thing', code: 'LX-HAZE', alias: 'haze thing', score: 0.6, span: [0, 5] },
    ];
    const amb = findAmbiguities(
      spec([line('l1', null, { free_text: 'thing', quantity: 1 })]),
      cat,
      avConfig,
      prematches,
    );
    const unknown = amb.find((a) => a.code === 'UNKNOWN_ITEM')!;
    expect(unknown.candidate_options.map((o) => o.label)).toContain('Hazer (LX-HAZE)');
    expect(unknown.candidate_options.some((o) => o.label.includes('GHOST'))).toBe(false);
  });

  it('pax required but no pax-tiered items → MISSING_PAX with empty options', () => {
    // Catalogue with no pax-tiered and no per_pax items at all
    const flatCat = {
      ...cat,
      items: {
        MIC: { ...cat.items['MIC-WL-HH']!, code: 'MIC', tier_basis: null, tiers: [], companions: [] },
      },
    };
    const config = VerticalConfig.parse({
      ...avConfigParsedLike,
      required_fields: ['show_dates', 'pax'],
    });    const amb = findAmbiguities(
      spec([line('l1', 'MIC', { quantity: 1 })], { pax: null }),
      flatCat,
      config,
      [],
    );
    const pax = amb.find((a) => a.code === 'MISSING_PAX')!;
    expect(pax.candidate_options).toEqual([]);
  });
});

// ---- capacity: remaining branches ----
describe('capacity — remaining branches', () => {
  it('per_pax basis with pax null skips demand rows', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-NM-A', { pax: null })], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: demoDapurInventory,
      allocations: [],
    });
    expect(report.rows.filter((r2) => r2.inventory_code === 'DP-KITCHEN')).toHaveLength(0);
  });

  it('line item with empty inventory list is skipped', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-AUDIO', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: [] });
    expect(report.rows).toHaveLength(0);
  });

  it('item_code not in catalogue during capacity is skipped', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'GHOST-INV': {
          ...cat.items['MIC-WL-HH']!,
          code: 'GHOST-INV',
          inventory: [{ inventory_code: 'MIC-HH', basis: 'quantity' as const, qty_per: 1 }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'GHOST-INV', { quantity: 2 })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: [] });
    expect(report.rows).toHaveLength(0);
  });

  it('tentative allocation quantities count toward tentative totals', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 8, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Tentative A', status: 'tentative' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH')!;
    expect(row.allocated_tentative).toBe(8);
  });

  it('worstRow falls back to any row of the item when max_shortfall is 0', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'RIG-TRUSS', { quantity: 1 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'TRUSS-SET', quantity: 1, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Hold', status: 'confirmed' },
      ],
    });
    const item = report.items.find((i) => i.inventory_code === 'TRUSS-SET')!;
    expect(item.worst_status).toBe('tight');
    expect(item.max_shortfall).toBe(0);
    expect(item.subrent).toBeNull();
    expect(item.message).toContain('so only 1 are free');
  });

  it('spare exactly 0 is tight (spare === 0 branch)', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 14 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 2, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Two booked', status: 'confirmed' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH')!;
    // owned 16 − confirmed 2 = 14 available; needed 14 → spare 0 → tight
    expect(row.status).toBe('tight');
  });

  it('message date formatting via fmtDate', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 1 })], { show_dates: ['2026-12-14'] }),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [],
    });
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.message).toContain('on 14 Dec 2026');
  });
});

// ---- pricing: remaining ordering branches ----
describe('pricing — remaining ordering branches', () => {
  it('two items same category sort by sort_order', () => {
    const r = priceQuote({
      spec: spec([
        line('l1', 'MIC-WL-LAP', { quantity: 1 }),
        line('l2', 'MIC-WL-HH', { quantity: 1 }),
      ]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    // MIC-WL-HH sort_order 3 < MIC-WL-LAP 4
    expect(r.lines[0]!.key).toBe('MIC-WL-HH');
    expect(r.lines[1]!.key).toBe('MIC-WL-LAP');
  });

  it('MIN line (no item_code) sorts last via the 999 fallback', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 2 })]),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    expect(r.lines.at(-1)!.key).toBe('MIN');
  });

  it('gear_list carries unit_label for gear-category items', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.gear_list.find((g) => g.code === 'LX-MH')!.unit_label).toBe('pcs');
  });

  it('crew_list rehearsal_applicable lookup via items map', () => {
    const s = spec(
      [line('l1', 'CRW-AUDIO', { quantity: 1 })],
      { rehearsal_dates: ['2026-12-13'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const audio = r.crew_list.find((c) => c.code === 'CRW-AUDIO')!;
    expect(audio.rehearsal_days).toBe(1);
  });
});

// ---- margin: overtime fallbacks ----
describe('margin — overtime fallbacks', () => {
  it('OT item missing from the catalogue → suggested price 0', () => {
    const rules = {
      ...noMinRules,
      overtime: { crew_day_hours: 10, ot_item_code: 'GHOST-OT', ot_cost_per_hour_sen: 4500 },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-AUDIO', { quantity: 2 })], { hours_per_day: 14 }),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(r.margin!.uncharged_ot).toEqual({
      crew_hours: 8,
      est_cost_sen: 36000,
      suggested_price_sen: 0,
    });
  });

  it('crew_hours 0 (no eligible crew) → no uncharged OT', () => {
    const rules = {
      ...noMinRules,
      overtime: { crew_day_hours: 10, ot_item_code: 'CRW-OT', ot_cost_per_hour_sen: 4500 },
    };
    // CRW-HAND is crew but not ot_eligible; equipment lines never count
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-HAND', { quantity: 4 })], { hours_per_day: 12 }),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(r.margin!.uncharged_ot).toBeNull();
  });
});

// ---- diff: phrase edge branches ----
describe('diff — phrase edge branches', () => {
  it('removed REH line phrase uses before quantity with − sign', () => {
    const before = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { rehearsal_dates: ['2026-12-13'] }),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const after = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    const reh = d.lines.find((l) => l.key === 'REH:equipment')!;
    expect(reh.change).toBe('removed');
    expect(d.summary).toContain('−1 Rehearsal equipment');
  });

  it('added REH line phrase is "+N rehearsal days" / BM "+N hari raptai"', () => {
    const before = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const after = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { rehearsal_dates: ['2026-12-12', '2026-12-13'] }),
      catalogue: cat,
      rules: demoAVRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    expect(d.summary).toContain('+2 rehearsal days');
    expect(d.summary_ms).toContain('+2 hari raptai');
  });
});

// ---- apply-ops: rejected add_line keeps spec untouched ----
describe('apply-ops — rejected add_line', () => {
  it('rejected add_line does not change lines or next_line_seq', () => {
    const { spec: s } = applyOps(
      MITEC_V1,
      [{
        op: 'add_line',
        line: { item_ref: 'MIC-WL-HH', free_text: 'again', quantity: 2, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: '',
        confidence: 1,
      }],
      cat,
      demoAVRules,
    );
    expect(s.lines).toHaveLength(6);
    expect(s.next_line_seq).toBe(7);
  });
});
