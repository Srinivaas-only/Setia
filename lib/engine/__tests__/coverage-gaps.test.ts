/**
 * coverage-gaps.test.ts — targeted tests for derivation/edge branches that
 * the golden stories don't reach (B24, 100% coverage gate). Every value here
 * is computed by hand from the fixtures — same rules as the golden suite.
 */

import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { applyOps } from '../apply-ops';
import { diffQuotes } from '../diff';
import { checkCapacity } from '../capacity';
import { findAmbiguities } from '../ambiguities';
import { isoFromEpochMs, uniqueSorted } from '../dates';
import { formatBps } from '../money';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { VerticalConfig } from '../../domain/vertical-config';
import type { JobSpec, Prematch } from '../../domain/jobspec';
import type { ChangeOp } from '../../domain/ops';

const cat = demoAVCatalogue;

/** Spec factory: MITEC_V1 context with only the given lines. */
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

// No minimum-charge interference in small synthetic amounts (gotcha).
const noMinRules = { ...demoAVRules, minimum: null };
const noMinDapurRules = { ...demoDapurRules, minimum: null };

// =====================================================================
// pricing.ts — step 3 quantity derivation branches (§5.3)
// =====================================================================
describe('pricing — quantity derivation', () => {
  it('sqm via preset with size derives quantity from preset dimensions', () => {
    // LED-P48 preset 'std' = 6m × 3.5m = 21 sqm → tier B 15,000
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { preset_id: 'std' })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.quantity).toBe(21);
    expect(led.size).toEqual({ width_m: 6, height_m: 3.5 });
    expect(led.amount_sen).toBe(21 * 15000);
    expect(led.tier_label).toBe('B');
  });

  it('sqm preset without size uses line quantity', () => {
    // LED-P48 preset unknown (no size) + explicit quantity → quantity branch
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { preset_id: 'nope', quantity: 30 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.quantity).toBe(30);
    expect(led.amount_sen).toBe(30 * 15000); // tier B
  });

  it('sqm preset unknown and no quantity → MISSING_SIZE', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { preset_id: 'nope' })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced).toEqual([{ spec_line_id: 'l1', free_text: '', item_ref: 'LED-P48', reason: 'MISSING_SIZE' }]);
  });

  it('sqm item with no size, no preset, no quantity → MISSING_SIZE', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48')]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('MISSING_SIZE');
  });

  it('sqm item with no size but line quantity prices on quantity', () => {
    // T2-style: 20 sqm by quantity → tier A 18,000
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { quantity: 20 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.amount_sen).toBe(20 * 18000);
    expect(led.tier_label).toBe('A');
  });

  it('sqm item with explicit size derives quantity via round2 ceiling', () => {
    // 5.9m × 3.2m = 18.88 → round2 18.88 → ceil 19
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { size: { width_m: 5.9, height_m: 3.2 } })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.quantity).toBe(19);
  });

  it('sqm preset-less with no size and no quantity → MISSING_SIZE (already covered), LX-WASH preset quantity path', () => {
    // LX-WASH is per_day/pcs with presets — preset given, quantity null →
    // per-day package-less default 1 path is NOT triggered (quantity null on
    // non-package per_day → MISSING_QUANTITY).
    const r = priceQuote({
      spec: spec([line('l1', 'LX-WASH', { preset_id: 'p12', quantity: null })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('MISSING_QUANTITY');
  });

  it('per_pax line picks line.pax, then quantity, then spec.pax', () => {
    const rSpec = priceQuote({
      spec: spec([line('l1', 'DP-AIR')], { pax: 100 }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const air = rSpec.lines.find((l) => l.key === 'DP-AIR')!;
    expect(air.pax).toBe(100);
    expect(air.amount_sen).toBe(100 * 150);

    const rQty = priceQuote({
      spec: spec([line('l1', 'DP-AIR', { quantity: 7 })], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const air2 = rQty.lines.find((l) => l.key === 'DP-AIR')!;
    expect(air2.pax).toBe(7);
    expect(air2.amount_sen).toBe(7 * 150);

    const rLinePax = priceQuote({
      spec: spec([line('l1', 'DP-AIR', { pax: 9 })], { pax: 100 }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const air3 = rLinePax.lines.find((l) => l.key === 'DP-AIR')!;
    expect(air3.pax).toBe(9);
  });

  it('per_pax with pax null everywhere → MISSING_PAX_FOR_TIER', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-AIR')], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('MISSING_PAX_FOR_TIER');
  });

  it('flat item defaults quantity to 1', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'RIG-TRUSS', { quantity: null })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const truss = r.lines.find((l) => l.key === 'RIG-TRUSS')!;
    expect(truss.quantity).toBe(1);
    expect(truss.amount_sen).toBe(380000);
  });

  it('flat item with explicit quantity multiplies', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'RF-COORD', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const rf = r.lines.find((l) => l.key === 'RF-COORD')!;
    expect(rf.amount_sen).toBe(100000);
  });

  it('per_unit with quantity given uses it (TRN-KM mileage)', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'TRN-KM', { quantity: 120 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const km = r.lines.find((l) => l.key === 'TRN-KM')!;
    expect(km.amount_sen).toBe(120 * 400);
  });

  it('per_day package with no quantity defaults to 1 (SND-LA-PKG tier C)', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'SND-LA-PKG')]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const pkg = r.lines.find((l) => l.key === 'SND-LA-PKG')!;
    expect(pkg.quantity).toBe(1);
    expect(pkg.amount_sen).toBe(1200000);
  });

  it('VID-PROJ (per_day package, no tiers) with no quantity defaults to 1', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'VID-PROJ')]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const proj = r.lines.find((l) => l.key === 'VID-PROJ')!;
    expect(proj.quantity).toBe(1);
    expect(proj.amount_sen).toBe(90000);
  });

  it('non-package per_day with no quantity → MISSING_QUANTITY', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: null })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('MISSING_QUANTITY');
  });

  it('per_hour without hours → MISSING_HOURS (CRW-OT)', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-OT', { quantity: 8, hours: null })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('MISSING_HOURS');
  });

  it('per_hour with hours prices roundHalfUp(qty × hours × 2 × rate, 2)', () => {
    // CRW-OT 6,000/h; qty 3, hours 1.5 → roundHalfUp(3 × 1.5 × 2 × 6000, 2) = 27,000
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-OT', { quantity: 3, hours: 1.5 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const ot = r.lines.find((l) => l.key === 'CRW-OT')!;
    expect(ot.amount_sen).toBe(27000);
    // cost 4,500/h with the same formula → 20,250
    expect(ot.cost_sen).toBe(20250);
  });

  it('per_hour half-step: qty 1, hours 0.5', () => {
    // 1 × 0.5 × 2 × 6000 / 2 = 3,000
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-OT', { quantity: 1, hours: 0.5 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const ot = r.lines.find((l) => l.key === 'CRW-OT')!;
    expect(ot.amount_sen).toBe(3000);
    expect(ot.cost_sen).toBe(2250);
  });
});

// =====================================================================
// pricing.ts — tier selection null-pax path + helpers + lists
// =====================================================================
describe('pricing — tier selection edge paths', () => {
  it('pax-tier basis with null pax on a package line → MISSING_PAX_FOR_TIER via unpricedLineById', () => {
    // SND-LA-PKG tier_basis 'pax'; pax null and quantity null (package → qty 1)
    const r = priceQuote({
      spec: spec([line('l1', 'SND-LA-PKG')], { pax: null }),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced).toEqual([
      { spec_line_id: 'l1', free_text: 'SND-LA-PKG', item_ref: 'SND-LA-PKG', reason: 'MISSING_PAX_FOR_TIER' },
    ]);
  });

  it('unknown item_ref (not in catalogue) → UNKNOWN_ITEM', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'NO-SUCH-ITEM')]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.unpriced[0]!.reason).toBe('UNKNOWN_ITEM');
  });

  it('crew_list rehearsal_days is 0 when the role is not rehearsal-applicable', () => {
    const s = spec(
      [line('l1', 'SND-LA-PKG'), line('l2', 'MIC-WL-HH', { quantity: 1 })],
      { rehearsal_dates: ['2026-12-12', '2026-12-13'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const hand = r.crew_list.find((c) => c.code === 'CRW-HAND')!;
    expect(hand.rehearsal_days).toBe(0);
    const chief = r.crew_list.find((c) => c.code === 'CRW-CHIEF')!;
    expect(chief.rehearsal_days).toBe(2);
  });

  it('no show dates → MISSING_SHOW_DATES block warning and can_approve false', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { show_dates: [] }),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.show_days).toBe(1); // max(1, 0)
    expect(r.warnings.some((w) => w.code === 'MISSING_SHOW_DATES' && w.severity === 'block')).toBe(true);
    expect(r.can_approve).toBe(false);
  });
});

// =====================================================================
// pricing — ordering and lists (§5.3 steps 16–17)
// =====================================================================
describe('pricing — ordering and lists', () => {
  it('unknown category sorts last (order 99)', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'ZZ-WILD': { ...cat.items['MIC-WL-HH']!, code: 'ZZ-WILD', name: 'Wild item', category: 'wildcard', tier_basis: null, tiers: [], companions: [], presets: [] },
      },
    };
    const r = priceQuote({
      spec: spec([
        line('l1', 'ZZ-WILD', { quantity: 1 }),
        line('l2', 'MIC-WL-HH', { quantity: 1 }),
      ]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    // equipment (order 1) before wildcard (order 99); RF-COORD companion
    // (equipment, sort 6) still sorts before the wildcard item
    expect(r.lines[0]!.key).toBe('MIC-WL-HH');
    expect(r.lines[2]!.key).toBe('ZZ-WILD');
    expect(r.lines.map((l) => l.category).at(-1)).toBe('wildcard');
  });

  it('gear_list carries item unit_label', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 6 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const gear = r.gear_list.find((g) => g.code === 'MIC-WL-HH')!;
    expect(gear).toEqual({ code: 'MIC-WL-HH', name: 'Wireless handheld mic', quantity: 6, unit_label: 'pcs' });
  });

  it('rule lines are excluded from gear/crew lists', () => {
    const s = spec([line('l1', 'SND-LA-PKG')], { rehearsal_dates: ['2026-12-13'] });
    const r = priceQuote({ spec: s, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.gear_list.some((g) => g.code.includes('REH'))).toBe(false);
    expect(r.crew_list.every((c) => cat.crewCategories.includes('crew'))).toBe(true);
  });
});

// =====================================================================
// apply-ops.ts — uncovered op types + rejection branches (§5.8)
// =====================================================================
describe('apply-ops — remaining op types', () => {
  const update = (set: object, target: object = { line_id: 'l2' }): ChangeOp =>
    ({ op: 'update_line', target, set, evidence: '', confidence: 1 }) as ChangeOp;

  it('update_line by line_id sets fields', () => {
    const { spec, rejected } = applyOps(MITEC_V1, [update({ quantity: 8 })], cat, demoAVRules);
    expect(rejected).toHaveLength(0);
    expect(spec.lines.find((l) => l.id === 'l2')!.quantity).toBe(8);
  });

  it('update_line by item_ref finds the line', () => {
    const { spec } = applyOps(
      MITEC_V1,
      [update({ quantity: 9 }, { item_ref: 'MIC-WL-HH' })],
      cat,
      demoAVRules,
    );
    expect(spec.lines.find((l) => l.id === 'l2')!.quantity).toBe(9);
  });

  it('update_line with unknown line_id → UNKNOWN_TARGET', () => {
    const { rejected } = applyOps(
      MITEC_V1,
      [update({ quantity: 3 }, { line_id: 'l99' })],
      cat,
      demoAVRules,
    );
    expect(rejected[0]!.reason).toBe('UNKNOWN_TARGET');
  });

  it('update_line with item_ref target not in lines → UNKNOWN_TARGET', () => {
    const { rejected } = applyOps(
      MITEC_V1,
      [update({ quantity: 3 }, { item_ref: 'TRN-KM' })],
      cat,
      demoAVRules,
    );
    expect(rejected[0]!.reason).toBe('UNKNOWN_TARGET');
  });

  it('remove_line with unknown line_id → UNKNOWN_TARGET', () => {
    const { rejected } = applyOps(
      MITEC_V1,
      [{ op: 'remove_line', target: { line_id: 'l99' }, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(rejected[0]!.reason).toBe('UNKNOWN_TARGET');
  });

  it('remove_line by item_ref not present and not a companion → UNKNOWN_TARGET', () => {
    const { rejected } = applyOps(
      MITEC_V1,
      [{ op: 'remove_line', target: { item_ref: 'TRN-KM' }, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(rejected[0]!.reason).toBe('UNKNOWN_TARGET');
  });

  it('set_venue updates the venue', () => {
    const { spec, applied } = applyOps(
      MITEC_V1,
      [{ op: 'set_venue', venue: { label: 'KLCC', city: 'KL' }, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(applied).toHaveLength(1);
    expect(spec.venue).toEqual({ label: 'KLCC', city: 'KL' });
  });

  it('set_hours_per_day updates hours', () => {
    const { spec } = applyOps(
      MITEC_V1,
      [{ op: 'set_hours_per_day', hours: 12, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(spec.hours_per_day).toBe(12);
  });

  it('set_flag sets and clears flags', () => {
    const { spec } = applyOps(
      MITEC_V1,
      [
        { op: 'set_flag', flag: 'outstation', value: true, evidence: '', confidence: 1 },
        { op: 'set_flag', flag: 'rush', value: false, evidence: '', confidence: 1 },
      ],
      cat,
      demoAVRules,
    );
    expect(spec.flags.outstation).toBe(true);
    expect(spec.flags.rush).toBe(false);
  });

  it('note appends the text to assumptions (keeps existing)', () => {
    const { spec } = applyOps(
      { ...MITEC_V1, assumptions: ['Existing assumption'] },
      [{ op: 'note', text: 'Client brings own stage', evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(spec.assumptions).toEqual(['Existing assumption', 'Client brings own stage']);
  });

  it('set_rehearsal with no show dates → NO_SHOW_DATES', () => {
    const { rejected } = applyOps(
      { ...MITEC_V1, show_dates: [] },
      [{ op: 'set_rehearsal', count: 1, dates: null, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(rejected[0]!.reason).toBe('NO_SHOW_DATES');
  });

  it('set_rehearsal with placement none auto-places nothing, clears dates', () => {
    const rulesNone = { ...demoAVRules, rehearsal: { ...demoAVRules.rehearsal!, placement: 'none' as const } };
    const { spec, applied } = applyOps(
      MITEC_V1,
      [{ op: 'set_rehearsal', count: 2, dates: null, evidence: '', confidence: 1 }],
      cat,
      rulesNone,
    );
    expect(applied).toHaveLength(1);
    expect(spec.rehearsal_dates).toEqual([]);
  });

  it('set_rehearsal count 0 with auto placement yields empty dates', () => {
    const { spec } = applyOps(
      MITEC_V1,
      [{ op: 'set_rehearsal', count: 0, dates: null, evidence: '', confidence: 1 }],
      cat,
      demoAVRules,
    );
    expect(spec.rehearsal_dates).toEqual([]);
  });

  it('set_show_dates does not re-place manually-set rehearsal dates', () => {
    const ops: ChangeOp[] = [
      { op: 'set_rehearsal', count: 1, dates: ['2026-12-10'], evidence: '', confidence: 1 },
      { op: 'set_show_dates', dates: ['2026-12-20'], evidence: '', confidence: 1 },
    ];
    const { spec } = applyOps(MITEC_V1, ops, cat, demoAVRules);
    expect(spec.rehearsal_dates).toEqual(['2026-12-10']);
  });

  it('add_line appends with the next id', () => {
    const { spec } = applyOps(
      MITEC_V1,
      [{
        op: 'add_line',
        line: { item_ref: 'TRN-KM', free_text: 'mileage', quantity: 50, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: '',
        confidence: 1,
      }],
      cat,
      demoAVRules,
    );
    const added = spec.lines.find((l) => l.item_ref === 'TRN-KM')!;
    expect(added.id).toBe('l7');
    expect(added.origin).toBe('change');
    expect(spec.next_line_seq).toBe(8);
  });

  it('next_line_seq stays ahead of larger manual line ids', () => {
    const { spec } = applyOps(
      { ...MITEC_V1, next_line_seq: 3 },
      [{
        op: 'add_line',
        line: { item_ref: 'TRN-KM', free_text: 'mileage', quantity: 50, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: '',
        confidence: 1,
      }],
      cat,
      demoAVRules,
    );
    // lines go to l6, so seq must exceed 6 even though nextSeq started at 3
    expect(spec.next_line_seq).toBe(7);
  });
});

// =====================================================================
// dates.ts — isoFromEpochMs, uniqueSorted
// =====================================================================
describe('dates — isoFromEpochMs and uniqueSorted', () => {
  it('isoFromEpochMs renders the UTC calendar date', () => {
    expect(isoFromEpochMs(Date.parse('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(isoFromEpochMs(Date.parse('2026-12-14T18:45:02Z'))).toBe('2026-12-14');
  });

  it('uniqueSorted sorts and dedupes', () => {
    expect(uniqueSorted(['2026-12-14', '2026-12-12', '2026-12-14', '2026-12-13'])).toEqual([
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
    ]);
  });
});

// =====================================================================
// rules.ts — surcharge flat_sen + 'always' + date_range + skip branches
// =====================================================================
describe('rules — surcharge branches', () => {
  it('flat_sen surcharge with when always', () => {
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'flat', label: 'Rush fee', categories: ['equipment'], flat_sen: 50000, when: { type: 'always' as const } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    const sur = r.lines.find((l) => l.key === 'SUR:flat:equipment')!;
    expect(sur.amount_sen).toBe(50000);
    expect(sur.kind).toBe('surcharge');
    expect(sur.explanation).toBe('Rush fee');
  });

  it('surcharge rule with neither bps nor flat_sen is skipped', () => {
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'empty', label: 'Nothing', categories: ['equipment'], when: { type: 'always' as const } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(r.lines.find((l) => l.key === 'SUR:empty:equipment')).toBeUndefined();
  });

  it('date_range surcharge applies inside the range only', () => {
    const mkRules = (from: string) => ({
      ...noMinRules,
      surcharges: [
        { id: 'dr', label: 'Year-end', categories: ['equipment'], bps: 1000, when: { type: 'date_range' as const, from, to: '2026-12-31' } },
      ],
    });
    const inRange = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: mkRules('2026-12-01'),
      payments_sen: [],
    });
    expect(inRange.lines.find((l) => l.key === 'SUR:dr:equipment')!.amount_sen).toBe(6500); // 10% of 65,000 (incl. RF-COORD)

    const outRange = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: mkRules('2027-01-01'),
      payments_sen: [],
    });
    expect(outRange.lines.find((l) => l.key === 'SUR:dr:equipment')).toBeUndefined();
  });

  it('surcharge on a category with no item lines is skipped (base 0)', () => {
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'crewonly', label: 'Crew premium', categories: ['crew'], bps: 1000, when: { type: 'always' as const } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]), // equipment only
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(r.lines.find((l) => l.key === 'SUR:crewonly:crew')).toBeUndefined();
  });

  it('flag surcharge applies only when the flag is true', () => {
    const rules = {
      ...noMinRules,
      surcharges: [{ id: 'out', label: 'Outstation', categories: ['equipment'], bps: 1000, when: { type: 'flag' as const, flag: 'outstation' } }],
    };
    const on = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { flags: { outstation: true } }),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(on.lines.find((l) => l.key === 'SUR:out:equipment')!.amount_sen).toBe(6500); // 10% of 65,000
    const off = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })], { flags: {} }),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(off.lines.find((l) => l.key === 'SUR:out:equipment')).toBeUndefined();
  });

  it('weekday surcharge with non-matching weekday is skipped', () => {
    // 2026-12-14 is a Monday; rule for Sundays only
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'sun', label: 'Sunday premium', categories: ['equipment'], bps: 1000, when: { type: 'weekday' as const, days: [0] } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    expect(r.lines.find((l) => l.key === 'SUR:sun:equipment')).toBeUndefined();
  });
});

// =====================================================================
// rules.ts — rehearsal with per_hour component + ineligible categories
// =====================================================================
describe('rules — rehearsal edge branches', () => {
  it('rehearsal component with per_hour item uses the hourly formula', () => {
    // CRW-OT rehearsal_applicable is false, so use a synthetic per_hour crew
    // item that IS rehearsal-applicable.
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'CRW-OT-REH': { ...cat.items['CRW-OT']!, code: 'CRW-OT-REH', name: 'Rehearsal-hour tech', rehearsal_applicable: true },
      },
    };
    const s = spec(
      [line('l1', 'CRW-OT-REH', { quantity: 2, hours: 2.5 })],
      { rehearsal_dates: ['2026-12-13'] },
    );
    const r = priceQuote({ spec: s, catalogue: synthCat, rules: noMinRules, payments_sen: [] });
    const reh = r.lines.find((l) => l.key === 'REH:crew')!;
    // per_day_sen = roundHalfUp(2 × 2.5 × 2 × 6000, 2) = 30,000; × 1 day × 100% = 30,000
    expect(reh.amount_sen).toBe(30000);
    expect(reh.components![0]!.per_day_sen).toBe(30000);
  });

  it('rehearsal by_category entry with no eligible lines produces no REH line', () => {
    // transport has no rehearsal bps in demoAVRules; crew entry with only
    // CRW-HAND (not applicable) → no REH:crew line
    const s = spec(
      [line('l1', 'CRW-HAND', { quantity: 2 })],
      { rehearsal_dates: ['2026-12-13'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    expect(r.lines.find((l) => l.key === 'REH:crew')).toBeUndefined();
    expect(r.lines.find((l) => l.key === 'REH:transport')).toBeUndefined();
  });
});

// =====================================================================
// margin.ts — rehearsal-component cost nulls, revenue 0, margin null
// =====================================================================
describe('margin — branches', () => {
  it('rehearsal components with cost null or rate 0 contribute zero cost', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        // SND-LA-PKG clone without companions keeps the scenario minimal
        'SND-SOLO': { ...cat.items['SND-LA-PKG']!, code: 'SND-SOLO', name: 'Solo sound package', companions: [] },
        'SYN-NOCOST': { ...cat.items['MIC-WL-HH']!, code: 'SYN-NOCOST', name: 'Synthetic no-cost', cost_sen: null, tier_basis: null, tiers: [], companions: [], presets: [] },
        'SYN-ZERORATE': { ...cat.items['MIC-WL-HH']!, code: 'SYN-ZERORATE', name: 'Synthetic zero-rate', rate_sen: 0, cost_sen: null, tier_basis: null, tiers: [], companions: [], presets: [] },
      },
    };
    const s = spec(
      [
        line('l1', 'SND-SOLO'),
        line('l2', 'SYN-NOCOST', { quantity: 2 }),
        line('l3', 'SYN-ZERORATE', { quantity: 2 }),
      ],
      { rehearsal_dates: ['2026-12-12', '2026-12-13'] },
    );
    const r = priceQuote({ spec: s, catalogue: synthCat, rules: noMinRules, payments_sen: [] });
    const reh = r.lines.find((l) => l.key === 'REH:equipment')!;
    expect(reh.components!.length).toBeGreaterThanOrEqual(3);

    const m = r.margin!;
    // SND-SOLO 1,200,000 (cost 180,000); SYN-NOCOST excluded from margin as an
    // item line (cost null) but still part of the REH components:
    // REH:equipment = 50%×2×(1,200,000 + 30,000) = 1,230,000 with component
    // cost only from items whose cost is known (SND: 50%×2×180,000 = 180,000;
    // SYN-NOCOST: cost null → 0; SYN-ZERORATE: rate 0 → 0)
    expect(m.revenue_sen).toBe(2430000);
    expect(m.cost_sen).toBe(180000);
  });

  it('revenue 0 → margin_bps 0, below floor message', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'SYN-ZERORATE': { ...cat.items['MIC-WL-HH']!, code: 'SYN-ZERORATE', name: 'Zero', rate_sen: 0, cost_sen: null, tier_basis: null, tiers: [], companions: [], presets: [] },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'SYN-ZERORATE', { quantity: 1 })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.margin!.revenue_sen).toBe(0);
    expect(r.margin!.margin_bps).toBe(0);
    expect(r.margin!.below_floor).toBe(true); // 0 < 2500
    expect(r.margin!.message).toBe("This quote's margin is 0%, below your usual 25%.");
  });

  it('rules.margin null → margin report null', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: { ...noMinRules, margin: null },
      payments_sen: [],
    });
    expect(r.margin).toBeNull();
  });

  it('surcharge line counts as revenue with zero cost', () => {
    const rules = {
      ...noMinRules,
      surcharges: [
        { id: 'flat', label: 'Rush fee', categories: ['equipment'], flat_sen: 50000, when: { type: 'always' as const } },
      ],
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules,
      payments_sen: [],
    });
    // revenue 15,000 (MIC) + 50,000 (RF-COORD) + 50,000 (flat surcharge);
    // cost 1,000 (MIC) + 0 (RF-COORD cost 0)
    expect(r.margin!.revenue_sen).toBe(115000);
    expect(r.margin!.cost_sen).toBe(1000);
    expect(r.margin!.covered_revenue_bps).toBe(10000); // all cost-known or zero-cost
  });
});

// =====================================================================
// diff.ts — changed lines & phrases
// =====================================================================
describe('diff — changed lines and phrases', () => {
  it('changed line reports fields and amount delta; summary carries only the balance phrase', () => {
    const before = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 6 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const after = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 10 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    const changed = d.lines.find((l) => l.change === 'changed')!;
    expect(changed.key).toBe('MIC-WL-HH');
    expect(changed.fields).toContain('quantity');
    expect(changed.amount_delta_sen).toBe(4 * 15000);
    // §5.6: summary lists removed/added line phrases only — a pure quantity
    // change contributes just the balance phrase.
    // MIC 60,000 + RF-COORD 0 delta, tax 6% → balance 63,600
    expect(d.summary).toBe('balance due +RM636.00');
    expect(d.summary_ms).toBe('baki perlu dibayar +RM636.00');
    expect(d.gear.find((g) => g.code === 'MIC-WL-HH')!.delta).toBe(4);
  });

  it('removed line phrase uses before quantity with − sign', () => {
    const before = priceQuote({
      spec: spec([line('l1', 'LX-FS', { quantity: 4 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const after = priceQuote({
      spec: spec([]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    expect(d.summary).toContain('−4 Follow-spot');
    // both removed lines (LX-FS + its CRW-FS companion) plus the balance drop
    expect(d.summary).toBe('−4 Follow-spot, −4 Follow-spot operator, balance due -RM3,840.00');
  });

  it('empty-to-empty diff says No changes', () => {
    const r = priceQuote({ spec: spec([]), catalogue: cat, rules: noMinRules, payments_sen: [] });
    const d = diffQuotes(r, r);
    expect(d.summary).toBe('No changes');
    expect(d.summary_ms).toBe('Tiada perubahan');
  });

  it('unchanged gear/crew rows are omitted from diff (delta 0)', () => {
    const before = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 6 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const after = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 6 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    expect(d.gear).toHaveLength(0);
    expect(d.crew).toHaveLength(0);
  });

  it('crew appearing only in after is reported (before null path)', () => {
    const before = priceQuote({ spec: spec([]), catalogue: cat, rules: noMinRules, payments_sen: [] });
    const after = priceQuote({
      spec: spec([line('l1', 'CRW-AUDIO', { quantity: 2 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const d = diffQuotes(before, after);
    const crew = d.crew.find((c) => c.code === 'CRW-AUDIO')!;
    expect(crew.before_person_days).toBe(0);
    expect(crew.after_person_days).toBe(2);
  });

  it('capacity_new_clashes: clash present in after only', () => {
    const mkResult = (date: string) => {
      const s = spec([line('l1', 'LX-MH', { quantity: 12 })], { show_dates: [date] });
      const r = priceQuote({ spec: s, catalogue: cat, rules: noMinRules, payments_sen: [] });
      return { ...r, capacity: checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: demoAVAllocations }) };
    };
    const before = mkResult('2026-12-14'); // no clash
    const after = mkResult('2026-12-19'); // clash LX-MH
    const d = diffQuotes(before, after);
    expect(d.capacity_new_clashes).toContain('LX-MH');
  });
});

// =====================================================================
// capacity.ts — pax-basis null path, unknown inventory, blockers filter
// =====================================================================
describe('capacity — remaining branches', () => {
  it('pax-basis inventory with null pax skips demand (no row)', () => {
    // DP-NM-A → DP-KITCHEN basis pax. pax null → perUnit null → skip.
    const r = priceQuote({
      spec: spec([line('l1', 'DP-NM-A', { pax: null })], { pax: null }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: [],
      allocations: [],
    });
    expect(report.rows).toHaveLength(0);
    expect(report.items).toHaveLength(0);
  });

  it('inventory code missing from the inventory list is skipped', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-KHEMAH', { quantity: 1 })]),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: [], // KHEMAH-SET not listed
      allocations: [],
    });
    expect(report.rows).toHaveLength(0);
  });

  it('allocations outside the date window and other codes do not block', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-MH', { quantity: 4 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 16, start_date: '2027-01-01', end_date: '2027-01-02', booking_label: 'Far booking', status: 'confirmed' },
        { inventory_code: 'MIC-HH', quantity: 16, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Other gear', status: 'confirmed' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH' && r2.date === '2026-12-14')!;
    expect(row.allocated_confirmed).toBe(0);
    expect(row.status).toBe('ok');
    expect(row.blocking_bookings).toHaveLength(0);
  });

  it('status ok lists blocking labels only when available < owned', () => {
    // needed 1, owned 16, confirmed 1 → available 15, spare 14 ≥ 2 → ok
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
        { inventory_code: 'LX-MH', quantity: 1, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Small hold', status: 'confirmed' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH' && r2.date === '2026-12-14')!;
    expect(row.status).toBe('ok');
    // available (15) < owned (16) → the label passes the filter and is listed
    expect(row.blocking_bookings).toEqual(['Small hold']);
  });

  it('line.days shorter than show dates slices demand dates', () => {
    const s = spec(
      [line('l1', 'LX-MH', { quantity: 2, days: 2 })],
      { show_dates: ['2026-12-14', '2026-12-15', '2026-12-16'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: noMinRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [],
    });
    const dates = report.rows.filter((r2) => r2.inventory_code === 'LX-MH').map((r2) => r2.date);
    expect(dates).toEqual(['2026-12-14', '2026-12-15']);
  });

  it('tentative hold causes tentative_conflict with "tentative holds" message', () => {
    // TRUSS-SET: owned 2, subrent null → no sub-rent suggestion, so the
    // tentative-holds branch of the message fires.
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
        { inventory_code: 'TRUSS-SET', quantity: 2, start_date: '2026-12-14', end_date: '2026-12-14', booking_label: 'Tentative hold', status: 'tentative' },
      ],
    });
    const row = report.rows.find((r2) => r2.inventory_code === 'TRUSS-SET' && r2.date === '2026-12-14')!;
    // needed 1 ≤ owned 2 − confirmed 0 → not clash; shortfall 1 − 0 = 1 > 0
    expect(row.allocated_tentative).toBe(2);
    expect(row.shortfall).toBe(1);
    expect(row.status).toBe('tentative_conflict');
    const item = report.items.find((i) => i.inventory_code === 'TRUSS-SET')!;
    expect(item.message).toContain('tentative holds');
    expect(item.message_ms).toContain('tempahan tentatif');
  });

  it('BM message mirrors EN for the clash case', () => {
    const s = spec([line('l1', 'LX-MH', { quantity: 12 })], { show_dates: ['2026-12-19'] });
    const r = priceQuote({ spec: s, catalogue: cat, rules: noMinRules, payments_sen: [] });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: demoAVInventory, allocations: demoAVAllocations });
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.message_ms).toBe(
      'Job ini perlukan 12 × Moving head; 12 daripada 16 sudah ditempah (KLCC corporate gala (Client K)) pada 19 Dec 2026, tinggal 4. Sewa luar 8? Anggaran kos RM1,440.00.',
    );
  });

  it('subrent suggestion covers multi-date shortfall sum', () => {
    // 12 moving heads needed on both 18 and 19 Dec, 12 confirmed each day →
    // shortfall 8 per date → total cost 8 × 2 × 18,000
    const s = spec(
      [line('l1', 'LX-MH', { quantity: 12 })],
      { show_dates: ['2026-12-18', '2026-12-19'] },
    );
    const r = priceQuote({ spec: s, catalogue: cat, rules: noMinRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: cat,
      inventory: demoAVInventory,
      allocations: [
        { inventory_code: 'LX-MH', quantity: 12, start_date: '2026-12-18', end_date: '2026-12-18', booking_label: 'Gala A (Client K)', status: 'confirmed' },
        { inventory_code: 'LX-MH', quantity: 12, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'Gala B (Client L)', status: 'confirmed' },
      ],
    });
    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.subrent!.total_cost_sen).toBe(8 * 2 * 18000);
    expect(item.dates_short).toEqual(['2026-12-18', '2026-12-19']);
  });

  it('negative/zero demand rows are skipped', () => {
    // Zero-quantity demand cannot come from a positive-quantity line; the
    // needed <= 0 guard skips rows whose demand summed to nothing.
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-WL-HH', { quantity: 1 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const report = checkCapacity({ result: r, catalogue: cat, inventory: [], allocations: [] });
    expect(report.rows).toHaveLength(0);
  });
});

// =====================================================================
// ambiguities.ts — prematch conflict, dedupe, presets, quantity options
// =====================================================================
describe('ambiguities — prematch and option edge branches', () => {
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

  it('prematch top-2 within 0.1 → ITEM_AMBIGUOUS even with high line confidence', () => {
    const prematches: Prematch[] = [
      { phrase: 'lampu', code: 'LX-WASH', alias: 'lampu warna', score: 0.8, span: [0, 5] },
      { phrase: 'lampu', code: 'LX-MH', alias: 'lampu bergerak', score: 0.75, span: [0, 5] },
    ];
    // spec chose the top-1 (LX-WASH); a close second (LX-MH) exists → conflicted
    const amb = findAmbiguities(
      spec([line('l1', 'LX-WASH', { quantity: 12, confidence: 0.9, free_text: 'lampu' })]),
      cat,
      avConfig,
      prematches,
    );
    const item = amb.find((a) => a.code === 'ITEM_AMBIGUOUS')!;
    expect(item.candidate_options.map((o) => o.label)).toContain('Moving head (beam/spot) (LX-MH)');
    expect(item.candidate_options.map((o) => o.label)).toContain('Skip this item');
  });

  it('prematch not conflicted when only one candidate', () => {
    const prematches: Prematch[] = [
      { phrase: 'lampu', code: 'LX-MH', alias: 'lampu bergerak', score: 0.9, span: [0, 5] },
    ];
    const amb = findAmbiguities(
      spec([line('l1', 'LX-MH', { quantity: 12, confidence: 0.9 })]),
      cat,
      avConfig,
      prematches,
    );
    expect(amb.some((a) => a.code === 'ITEM_AMBIGUOUS')).toBe(false);
  });

  it('prematch below alias_prematch_min → no conflict', () => {
    const prematches: Prematch[] = [
      { phrase: 'lampu', code: 'LX-WASH', alias: 'lampu warna', score: 0.4, span: [0, 5] },
      { phrase: 'lampu', code: 'LX-MH', alias: 'lampu bergerak', score: 0.35, span: [0, 5] },
    ];
    const amb = findAmbiguities(
      spec([line('l1', 'LX-MH', { quantity: 12, confidence: 0.9 })]),
      cat,
      avConfig,
      prematches,
    );
    expect(amb.some((a) => a.code === 'ITEM_AMBIGUOUS')).toBe(false);
  });

  it('MISSING_QUANTITY options default [2,4,8,12] for preset-less items', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'LX-MH', { quantity: null })]),
      cat,
      avConfig,
      [],
    );
    const missing = amb.find((a) => a.code === 'MISSING_QUANTITY')!;
    expect(missing.candidate_options.map((o) => o.label)).toEqual(['2', '4', '8', '12']);
    expect(missing.blocking).toBe(false);
  });

  it('MISSING_QUANTITY skips sqm/package/flat items and lines with size', () => {
    const amb = findAmbiguities(
      spec([
        line('l1', 'LED-P48', { quantity: null, size: { width_m: 6, height_m: 3.5 } }),
        line('l2', 'SND-LA-PKG', { quantity: null }),
        line('l3', 'RIG-TRUSS', { quantity: null }),
      ]),
      cat,
      avConfig,
      [],
    );
    // pax 1500 set on spec → no MISSING_PAX; nothing is MISSING_QUANTITY
    expect(amb.some((a) => a.code === 'MISSING_QUANTITY')).toBe(false);
  });

  it('MISSING_PAX options dedupe identical pax tiers across items', () => {
    // Demo Dapur has several pax-tiered items sharing the same tier
    // boundaries; options must be exactly 3 (A/B/C), not one per item.
    const amb = findAmbiguities(
      spec([line('l1', 'DP-NM-A', { pax: null })], { pax: null }),
      demoDapurCatalogue,
      avConfig,
      [],
    );
    const pax = amb.find((a) => a.code === 'MISSING_PAX')!;
    expect(pax.candidate_options.map((o) => o.label)).toEqual(['Up to 299', '300–599', '600+']);
  });

  it('UNKNOWN_ITEM alias candidates and skip option with remove op', () => {
    const amb = findAmbiguities(
      spec([line('l1', null, { free_text: 'moving light', quantity: 2 })]),
      cat,
      avConfig,
      [],
    );
    const unknown = amb.find((a) => a.code === 'UNKNOWN_ITEM')!;
    expect(unknown.candidate_options[0]!.label).toBe('Moving head (beam/spot) (LX-MH)');
    const skip = unknown.candidate_options.at(-1)!;
    expect(skip.label).toBe('Not something we offer — skip');
    expect(skip.ops[0]).toMatchObject({ op: 'remove_line' });
  });

  it('UNKNOWN_ITEM options include a prematch candidate not found by alias', () => {
    const prematches: Prematch[] = [
      { phrase: 'hazer thing', code: 'LX-HAZE', alias: 'hazer', score: 0.9, span: [0, 11] },
    ];
    const amb = findAmbiguities(
      spec([line('l1', null, { free_text: 'hazer thing', quantity: 1 })]),
      cat,
      avConfig,
      prematches,
    );
    const unknown = amb.find((a) => a.code === 'UNKNOWN_ITEM')!;
    expect(unknown.candidate_options[0]!.label).toBe('Hazer (LX-HAZE)');
  });

  it('MISSING_SIZE options map presets to update_line ops with size', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'LED-P48', { quantity: null })]),
      cat,
      avConfig,
      [],
    );
    const size = amb.find((a) => a.code === 'MISSING_SIZE')!;
    const first = size.candidate_options[0]!;
    expect(first.ops[0]).toMatchObject({
      op: 'update_line',
      target: { line_id: 'l1' },
      set: { preset_id: 'std', size: { width_m: 6, height_m: 3.5 } },
    });
  });

  it('topAlternatives falls back to the current item at 0.6 with no prematches', () => {
    const amb = findAmbiguities(
      spec([line('l1', 'LX-MH', { quantity: 2, confidence: 0.3 })]),
      cat,
      avConfig,
      [],
    );
    const item = amb.find((a) => a.code === 'ITEM_AMBIGUOUS')!;
    expect(item.candidate_options).toHaveLength(2);
    expect(item.candidate_options[0]!.label).toBe('Moving head (beam/spot) (LX-MH)');
  });
});

// =====================================================================
// explain.ts — templates for remaining unit shapes (TECH §5.4)
// =====================================================================
describe('explain — templates for remaining unit shapes', () => {
  it('per_pax with tier prints pax × name @ rate (tier L: min–max pax)', () => {
    const kenduri = spec(
      [line('l1', 'DP-NM-A', { pax: 300 })],
      { show_dates: ['2026-12-26'], pax: 300 },
    );
    const r = priceQuote({ spec: kenduri, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    const nasi = r.lines.find((l) => l.key === 'DP-NM-A')!;
    expect(nasi.explanation).toBe(
      '300 pax × Nasi Minyak Set A (nasi minyak, ayam masak merah, dalca sayur, acar buah, papadom) @ RM16.50/pax (tier B: 300–599 pax)',
    );
  });

  it('per_pax without tier omits the tier suffix', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'DP-AIR', { pax: 5 })], { pax: 5 }),
      catalogue: demoDapurCatalogue,
      rules: noMinDapurRules,
      payments_sen: [],
    });
    const air = r.lines.find((l) => l.key === 'DP-AIR')!;
    expect(air.explanation).toBe('5 pax × Air sirap bandung / teh o ais @ RM1.50/pax');
  });

  it('per_hour explanation is qty × hours h × name @ rate/h', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'CRW-OT', { quantity: 8, hours: 3 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const ot = r.lines.find((l) => l.key === 'CRW-OT')!;
    expect(ot.explanation).toBe('8 × 3 h × Crew overtime @ RM60.00/h');
  });

  it('per_unit explanation is qty × name @ rate/label', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'TRN-KM', { quantity: 120 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const km = r.lines.find((l) => l.key === 'TRN-KM')!;
    expect(km.explanation).toBe('120 × Outstation mileage @ RM4.00/km');
  });

  it('sqm explanation trims trailing zeros from fractional metres', () => {
    // 5.5m × 3.0m → '5.5m × 3m'; ceil(5.5 × 3.0) = ceil(16.5) = 17 → tier A
    const r = priceQuote({
      spec: spec([line('l1', 'LED-P48', { size: { width_m: 5.5, height_m: 3 } })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const led = r.lines.find((l) => l.key === 'LED-P48')!;
    expect(led.explanation).toBe(
      'LED wall P4.8 5.5m × 3m = 17 sqm × 1 day @ RM180.00/sqm/day (tier A: 1–20 sqm)',
    );
  });

  it('pax-tier package explanation with tier for pax (min–max) suffix', () => {
    const r = priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [] });
    const pkg = r.lines.find((l) => l.key === 'SND-LA-PKG')!;
    expect(pkg.explanation).toBe(
      'Line array sound package, tier C for 1,500 pax (801–2,000) × 1 day @ RM12,000.00/day',
    );
  });
});

// =====================================================================
// companions.ts — aggregation branches
// =====================================================================
describe('companions — aggregation branches', () => {
  it('per_pax companion with spec.pax null → COMPANION_MISSING_PAX warning', () => {
    // Synthetic: a resolvable per_day item carrying a per_pax companion;
    // spec.pax null → the companion cannot be quantified.
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'MIC-PAXCOMP': {
          ...cat.items['MIC-WL-HH']!,
          code: 'MIC-PAXCOMP',
          companions: [{ code: 'CRW-AUDIO', mode: 'per_pax' as const, ratio: 5 }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-PAXCOMP', { quantity: 1 })], { pax: null }),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.warnings.some((w) => w.code === 'COMPANION_MISSING_PAX')).toBe(true);
    // the companion line is not emitted
    expect(r.lines.find((l) => l.key === 'CRW-AUDIO')).toBeUndefined();
  });

  it('per_pax companion ceil(pax / ratio)', () => {
    const kenduri = spec(
      [line('l1', 'DP-NM-A', { pax: 300 })],
      { pax: 300, show_dates: ['2026-12-26'] },
    );
    const r = priceQuote({ spec: kenduri, catalogue: demoDapurCatalogue, rules: noMinDapurRules, payments_sen: [] });
    const server = r.lines.find((l) => l.key === 'DP-SERVER')!;
    expect(server.quantity).toBe(6);
    expect(server.amount_sen).toBe(6 * 12000);
    expect(server.explanation).toContain('— added with DP-NM-A');
  });

  it('unknown companion code is skipped silently', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'MIC-BROKEN': {
          ...cat.items['MIC-WL-HH']!,
          code: 'MIC-BROKEN',
          companions: [{ code: 'DOES-NOT-EXIST', mode: 'per_job' as const }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-BROKEN', { quantity: 1 })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    expect(r.lines.filter((l) => l.origin === 'companion')).toHaveLength(0);
  });

  it('per_unit companion qty scales with parent quantity (CRW-FS per LX-FS)', () => {
    const r = priceQuote({
      spec: spec([line('l1', 'LX-FS', { quantity: 3 })]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const fsOp = r.lines.find((l) => l.key === 'CRW-FS')!;
    expect(fsOp.quantity).toBe(3);
    expect(fsOp.parent_codes).toEqual(['LX-FS']);
  });

  it('per_job companion without qty defaults to 1', () => {
    const synthCat = {
      ...cat,
      items: {
        ...cat.items,
        'MIC-NOQTY': {
          ...cat.items['MIC-WL-HH']!,
          code: 'MIC-NOQTY',
          companions: [{ code: 'CON-AUD', mode: 'per_job' as const }],
        },
      },
    };
    const r = priceQuote({
      spec: spec([line('l1', 'MIC-NOQTY', { quantity: 2 })]),
      catalogue: synthCat,
      rules: noMinRules,
      payments_sen: [],
    });
    const con = r.lines.find((l) => l.key === 'CON-AUD')!;
    expect(con.quantity).toBe(1);
  });

  it('companion already requested as a line is suppressed', () => {
    const r = priceQuote({
      spec: spec([
        line('l1', 'LX-FS', { quantity: 2 }),
        line('l2', 'CRW-FS', { quantity: 5 }),
      ]),
      catalogue: cat,
      rules: noMinRules,
      payments_sen: [],
    });
    const fsOp = r.lines.find((l) => l.key === 'CRW-FS')!;
    expect(fsOp.quantity).toBe(5);
    expect(fsOp.origin).toBe('requested');
  });
});

// =====================================================================
// money.ts — formatBps negative tenths branch
// =====================================================================
describe('money — formatBps negative fractional', () => {
  it('negative bps with fractional tenths prints -x.y%', () => {
    expect(formatBps(-875)).toBe('-8.8%');
    expect(formatBps(-85)).toBe('-0.9%');
  });
});

describe('job discount (owner goodwill)', () => {
  const base = { ...MITEC_V1 };
  const price = (discount: JobSpec['discount']) => priceQuote({ spec: { ...base, discount }, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
  it('an amount comes off the subtotal exactly, and SST is charged on the discounted amount', () => {
    const before = price(null);
    const after = price({ kind: 'amount', amount_sen: 30_000 });
    expect(after.totals.subtotal_sen).toBe(before.totals.subtotal_sen - 30_000);
    expect(after.totals.tax_sen).toBeLessThan(before.totals.tax_sen);
    expect(after.lines.every((l) => l.amount_sen >= 0)).toBe(true);
    expect(after.warnings.find((w) => w.code === 'JOB_DISCOUNT')?.data?.discount_sen).toBe(30_000);
  });
  it('a percentage is taken from the subtotal', () => {
    const before = price(null);
    expect(price({ kind: 'percent', bps: 1000 }).totals.subtotal_sen).toBe(before.totals.subtotal_sen - Math.round(before.totals.subtotal_sen / 10));
  });
  it('never goes below zero', () => {
    expect(price({ kind: 'amount', amount_sen: 999_999_999 }).totals.subtotal_sen).toBe(0);
  });
  it('set_discount sets and clears it', () => {
    const set = applyOps(base, [{ op: 'set_discount', discount: { kind: 'percent', bps: 500 }, evidence: '5% off', confidence: 1 }], demoAVCatalogue, demoAVRules);
    expect(set.spec.discount).toEqual({ kind: 'percent', bps: 500 });
    expect(applyOps(set.spec, [{ op: 'set_discount', discount: null, evidence: 'no discount', confidence: 1 }], demoAVCatalogue, demoAVRules).spec.discount).toBeNull();
  });
  it('a quote with nothing priced ignores the discount', () => {
    expect(priceQuote({ spec: { ...base, lines: [], discount: { kind: 'amount', amount_sen: 100 } }, catalogue: demoAVCatalogue, rules: { ...demoAVRules, minimum: null }, payments_sen: [] }).totals.subtotal_sen).toBe(0);
  });
});
