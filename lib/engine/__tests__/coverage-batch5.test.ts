/**
 * coverage-batch5.test.ts — final v8 branch closures (B24).
 */

import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { checkCapacity } from '../capacity';
import { findAmbiguities } from '../ambiguities';
import { demoAVCatalogue, demoAVRules, demoAVInventory } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules, demoDapurInventory } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { VerticalConfig } from '../../domain/vertical-config';
import type { JobSpec } from '../../domain/jobspec';

const cat = demoAVCatalogue;

function spec(lines: JobSpec['lines'], extra: Partial<JobSpec> = {}): JobSpec {
  return { ...MITEC_V1, lines, next_line_seq: lines.length + 1, ...extra } as JobSpec;
}

function line(id: string, item_ref: string | null, over: Partial<JobSpec['lines'][number]> = {}) {
  return {
    id, item_ref, free_text: '', quantity: null, size: null, preset_id: null, days: null,
    hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const, ...over,
  };
}

const noMinRules = { ...demoAVRules, minimum: null };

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

describe('coverage batch 5', () => {
  it('sqm item without tiers: no tier suffix in the explanation', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-SQM-NOTIER': {
          ...cat.items['LED-P48']!,
          code: 'SYN-SQM-NOTIER',
          name: 'Flat-rate LED',
          rate_sen: 12000,
          cost_sen: null,
          tier_basis: null,
          tiers: [],
          companions: [],
          presets: [],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'SYN-SQM-NOTIER', { size: { width_m: 4, height_m: 3 } })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'SYN-SQM-NOTIER')!;
    // 12 sqm flat rate, no tier label → no suffix
    expect(led.amount_sen).toBe(12 * 12000);
    expect(led.explanation).toBe('Flat-rate LED 4m × 3m = 12 sqm × 1 day @ RM120.00/sqm/day');
  });

  it('MISSING_SIZE preset without size spreads an empty set op', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-SQM-PRESET': {
          ...cat.items['LED-P48']!,
          code: 'SYN-SQM-PRESET',
          name: 'LED with sizeless preset',
          rate_sen: 12000,
          cost_sen: null,
          tier_basis: null,
          tiers: [],
          companions: [],
          presets: [{ id: 'noid', label: 'Mystery size' }],
        },
      },
    };
    const amb = findAmbiguities(
      spec([line('l1', 'SYN-SQM-PRESET')]),
      synthCat,
      avConfig,
      [],
    );
    const size = amb.find((a) => a.code === 'MISSING_SIZE')!;
    expect(size.candidate_options[0]!.ops[0]).toMatchObject({
      op: 'update_line',
      set: { preset_id: 'noid' },
    });
  });

  it('MISSING_QUANTITY skip: ghost item with null quantity', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'GHOST-ITEM', { quantity: null })]),
      cat,
      avConfig,
      [],
    );
    expect(amb.some((a) => a.code === 'MISSING_QUANTITY')).toBe(false);
  });

  it('zero-quantity allocation does not become a blocker', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 1 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 0, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Zero hold', status: 'confirmed' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH')!;
    expect(row.blocking_bookings).toHaveLength(0);
  });

  it('inventory with subrent cost but null label defaults to "Partner rental"', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 12 })], { show_dates: ['2026-12-19'] }),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const invNoLabel = demoAVInventory.map((i) =>
      i.code === 'LX-MH' ? { ...i, subrent_label: null } : i,
    );
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: invNoLabel,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 12, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'Gala', status: 'confirmed' },
      ],
    });
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.subrent!.supplier_label).toBe('Partner rental');
  });

  it('same-rank later row keeps the earlier worst status', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'RIG-TRUSS', { quantity: 1 })], {
        show_dates: ['2026-12-14', '2026-12-15'],
      }),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'TRUSS-SET', quantity: 1, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Hold A', status: 'confirmed' },
        { inventory_code: 'TRUSS-SET', quantity: 1, start_date: '2026-12-15', end_date: '2026-12-15', booking_label: 'Hold B', status: 'confirmed' },
      ],
    });
    const item = report.items.find((i) => i.inventory_code === 'TRUSS-SET')!;
    expect(item.worst_status).toBe('tight');
    expect(item.dates_short).toEqual([]);
  });

  it('per_hour rehearsal component through the full pipeline', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'CRW-OT-REH': { ...cat.items['CRW-OT']!, code: 'CRW-OT-REH', name: 'Rehearsal-hour tech', rehearsal_applicable: true },
      },
    };
    const s = spec([line('l1', 'CRW-OT-REH', { quantity: 2, hours: 2.5 })], {
      rehearsal_dates: ['2026-12-13'],
    });
    const r = priceQuote({ spec: s, catalogue: synthCat, rules: noMinRules, payments_sen: [] });
    const reh = r.lines.find((l) => l.key === 'REH:crew')!;
    // per_day_sen = roundHalfUp(2 × 2.5 × 2 × 6000, 2) = 30,000; × 1 day × 100%
    expect(reh.amount_sen).toBe(30000);
  });

  it('pax null line for a pax-basis inventory item skips demand', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-NM-A', { pax: null })], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: { ...demoDapurRules, minimum: null },
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: demoDapurInventory,
      allocations: [],
    });
    expect(report.rows).toHaveLength(0);
  });
});
