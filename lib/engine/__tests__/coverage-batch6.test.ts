/**
 * coverage-batch6.test.ts — last three v8 branch closures (B24).
 */

import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { checkCapacity } from '../capacity';
import { findAmbiguities } from '../ambiguities';
import { demoAVCatalogue, demoAVRules, demoAVInventory } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules } from './fixtures/demo-dapur';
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

describe('coverage batch 6', () => {
  it('below tier minimum via priceQuote pushes the warning (pricing 163)', () => {
    // Demo Dapur pax tiers start at min 50; 10 pax → BELOW_TIER_MIN (info)
    const kenduri = spec(
      [line('l1', 'DP-NM-A', { pax: 10 })],
      { show_dates: ['2026-12-26'], pax: 10 },
    );
    const r = priceQuote({ spec: kenduri, catalogue: demoDapurCatalogue, rules: { ...demoDapurRules, minimum: null }, payments_sen: [] });
    const warn = r.warnings.find((w) => w.code === 'BELOW_TIER_MIN');
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('info');
    // tier A rate still applies (1,800/pax)
    expect(r.lines.find((l) => l.key === 'DP-NM-A')!.amount_sen).toBe(10 * 1800);
  });

  it('pax-basis inventory on a line with null pax skips the demand row (capacity 83)', () => {
    // A NON-per_pax item with a pax-basis inventory link: quantity prices the
    // line but the inventory demand is skipped because pax is null.
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-PAXINV': {
          ...cat.items['MIC-WL-HH']!,
          code: 'SYN-PAXINV',
          name: 'Mic needing pax-based inventory',
          inventory: [{ inventory_code: 'MIC-HH', basis: 'pax' as const, qty_per: 1 }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'SYN-PAXINV', { quantity: 2 })], { pax: null }),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: synthCat,
      inventory: demoAVInventory,
      allocations: [],
    });
    expect(report.rows).toHaveLength(0);
  });

  it('non-sqm line with preset_id and null quantity skips MISSING_QUANTITY (ambiguities 173)', () => {
    // MIC-WL-HH is per_day/pcs (not sqm); preset_id set, quantity null →
    // MISSING_QUANTITY loop continues at the preset_id arm.
    const amb = findAmbiguities(
      spec([line('l1', 'LX-WASH', { preset_id: 'p12', quantity: null })]),
      cat,
      avConfig,
      [],
    );
    expect(amb.some((a) => a.code === 'MISSING_QUANTITY')).toBe(false);
  });
});

describe('coverage batch 6b — rule lines in the ordering comparator', () => {
  it('two surcharge rules on the same category sort by key (item_code null path)', () => {
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'aaa', label: 'Fee A', categories: ['equipment'], bps: 500, when: { type: 'always' as const } },
        { id: 'zzz', label: 'Fee Z', categories: ['equipment'], bps: 500, when: { type: 'always' as const } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    // Both surcharge lines exist, same category/kind → key tie-break
    const keys = r.lines.map((l) => l.key);
    expect(keys).toContain('SUR:aaa:equipment');
    expect(keys).toContain('SUR:zzz:equipment');
    expect(keys.indexOf('SUR:aaa:equipment')).toBeLessThan(keys.indexOf('SUR:zzz:equipment'));
  });
});

describe('coverage batch 6c — worsening rows update worst_status', () => {
  it('a later, worse row raises the item worst status (ok → clash)', () => {
    const s = spec(
      [line('l1', 'LX-MH', { quantity: 2 })],
      { show_dates: ['2026-12-14', '2026-12-15'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: noMinRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        // 15 Dec only: 15 of 16 confirmed → needed 2 > 1 available → clash
        { inventory_code: 'LX-MH', quantity: 15, start_date: '2026-12-15', end_date: '2026-12-15', booking_label: 'Big hold', status: 'confirmed' },
      ],
    });
    const row14 = report.rows.find((r2) => r2.inventory_code === 'LX-MH' && r2.date === '2026-12-14')!;
    const row15 = report.rows.find((r2) => r2.inventory_code === 'LX-MH' && r2.date === '2026-12-15')!;
    expect(row14.status).toBe('ok');
    expect(row15.status).toBe('clash');
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    // worst_status raised from ok (first row) to clash (second row)
    expect(item.worst_status).toBe('clash');
    expect(item.max_shortfall).toBe(1);
    expect(item.dates_short).toEqual(['2026-12-15']);
  });
});
