import { describe, it, expect } from 'vitest';
import { selectTier } from '../tiers';
import { expandCompanions } from '../companions';
import { demoAVCatalogue } from './fixtures/demo-av';
import { demoDapurCatalogue } from './fixtures/demo-dapur';
import { JobSpec } from '../../domain/jobspec';
import type { ResolvedLine } from '../types';

const cat = demoAVCatalogue;

// T2 — LED tier cliff (TECH §5.10)
describe('T2 — LED tier cliff', () => {
  it('LED-P48 20 sqm -> tier A (18,000), 21-50 -> B (15,000), 51+ -> C (13,000)', () => {
    expect(selectTier(cat.items['LED-P48']!, 20).tier?.label).toBe('A');
    expect(selectTier(cat.items['LED-P48']!, 20).tier?.rate_sen).toBe(18000);
    expect(selectTier(cat.items['LED-P48']!, 21).tier?.label).toBe('B');
    expect(selectTier(cat.items['LED-P48']!, 21).tier?.rate_sen).toBe(15000);
    expect(selectTier(cat.items['LED-P48']!, 51).tier?.label).toBe('C');
    expect(selectTier(cat.items['LED-P48']!, 51).tier?.rate_sen).toBe(13000);
  });

  it('selectTier(LED-P48, 51) -> tier C and below-min returns tier A + BELOW_TIER_MIN', () => {
    const r = selectTier(cat.items['LED-P48']!, 51);
    expect(r.tier?.label).toBe('C');
    expect(r.tier?.rate_sen).toBe(13000);

    const low = selectTier(cat.items['LED-P48']!, 0);
    expect(low.tier?.label).toBe('A');
    expect(low.warning?.code).toBe('BELOW_TIER_MIN');
    expect(low.warning?.severity).toBe('info');
  });

  it('selectTier above max returns last tier + ABOVE_TIER_MAX (warn)', () => {
    // SND-LA-PKG has max null on tier D — use a bounded one via LED-P39 (max 50 -> last tier C max null)
    // For above-max behaviour, craft an item view: LED-P48 tier C max is null,
    // so use SND-LA-PKG (D max null) — no above-max there. Synthetic check:
    const synth = { ...cat.items['LED-P48']!, tiers: [{ label: 'A', min: 1, max: 20, rate_sen: 18000, cost_sen: 2000 }] };
    const r = selectTier(synth, 40);
    expect(r.tier?.label).toBe('A');
    expect(r.warning?.code).toBe('ABOVE_TIER_MAX');
    expect(r.warning?.severity).toBe('warn');
  });

  it('no tier_basis returns tier null', () => {
    expect(selectTier(cat.items['MIC-WL-HH']!, 6).tier).toBeNull();
  });
});

// T3 — pax tier for package (TECH §5.10)
describe('T3 — pax tier for package', () => {
  it('SND-LA-PKG: 1500 -> C (1,200,000); 2500 -> D (1,800,000); 300 -> A; 301 -> B', () => {
    expect(selectTier(cat.items['SND-LA-PKG']!, 1500).tier?.label).toBe('C');
    expect(selectTier(cat.items['SND-LA-PKG']!, 1500).tier?.rate_sen).toBe(1200000);
    expect(selectTier(cat.items['SND-LA-PKG']!, 2500).tier?.label).toBe('D');
    expect(selectTier(cat.items['SND-LA-PKG']!, 2500).tier?.rate_sen).toBe(1800000);
    expect(selectTier(cat.items['SND-LA-PKG']!, 300).tier?.label).toBe('A');
    expect(selectTier(cat.items['SND-LA-PKG']!, 301).tier?.label).toBe('B');
  });
});

// T4 — companions merge and suppression (TECH §5.10)
describe('T4 — companions', () => {
  const spec = (pax: number | null, lines: { code: string; qty: number }[]) =>
    JobSpec.parse({
      schema_version: 1,
      title: 'test',
      event_type: null,
      venue: null,
      show_dates: ['2026-12-14'],
      rehearsal_dates: [],
      pax,
      hours_per_day: null,
      flags: {},
      client_label: null,
      language: 'en',
      field_confidence: {},
      assumptions: [],
      next_line_seq: lines.length + 1,
      lines: lines.map((l, i) => ({
        id: `l${i + 1}`,
        item_ref: l.code,
        free_text: l.code,
        quantity: l.qty,
        size: null,
        preset_id: null,
        days: null,
        hours: null,
        pax: null,
        notes: null,
        confidence: 0.9,
        origin: 'extracted',
      })),
    });

  const resolved = (spec: JobSpec): ResolvedLine[] =>
    spec.lines
      .filter((l) => l.item_ref !== null && cat.items[l.item_ref])
      .map((l) => ({
        item: cat.items[l.item_ref!]!,
        spec_line_id: l.id,
        origin: 'requested' as const,
        quantity: l.quantity ?? 1,
        days: 1,
        hours: null,
        pax: null,
        size: null,
        parent_codes: [],
      }));

  it('exactly one RF-COORD with parents HH + LAP', () => {
    const s = spec(300, [
      { code: 'MIC-WL-HH', qty: 2 },
      { explicit: true, code: 'MIC-WL-LAP', qty: 1 } as never,
    ]);
    const { companions } = expandCompanions(resolved(s), s, cat);
    const rf = companions.filter((c) => c.item.code === 'RF-COORD');
    expect(rf).toHaveLength(1);
    expect(rf[0]!.quantity).toBe(1);
    expect(rf[0]!.parent_codes.sort()).toEqual(['MIC-WL-HH', 'MIC-WL-LAP']);
  });

  it('explicit requested CRW-FS 2 wins over companion per_unit', () => {
    const s = spec(null, [
      { code: 'LX-FS', qty: 4 },
      { code: 'CRW-FS', qty: 2 },
    ]);
    const { companions } = expandCompanions(resolved(s), s, cat);
    expect(companions.find((c) => c.item.code === 'CRW-FS')).toBeUndefined();
  });

  it('companion per_unit CRW-FS = 4 from 4 follow-spots', () => {
    const s = spec(null, [{ code: 'LX-FS', qty: 4 }]);
    const { companions } = expandCompanions(resolved(s), s, cat);
    const crw = companions.find((c) => c.item.code === 'CRW-FS');
    expect(crw).toBeDefined();
    expect(crw!.quantity).toBe(4);
    expect(crw!.parent_codes).toEqual(['LX-FS']);
  });

  it('per_pax companion ceil(pax/ratio) with null pax warns', () => {
    // Demo Dapur DP-SERVER per_pax ratio 50
    const dapurItems = demoDapurCatalogue;
    const s = spec(300, [{ code: 'DP-NM-A', qty: 1 }]);
    // Note: qty 1 on a per_pax line here just drives expansion; quantity derivation itself is pricing's job.
    const resolvedDapur: ResolvedLine[] = [
      {
        item: dapurItems.items['DP-NM-A']!,
        spec_line_id: 'l1',
        origin: 'requested',
        quantity: 300,
        days: 1,
        hours: null,
        pax: 300,
        size: null,
        parent_codes: [],
      },
    ];
    const { companions } = expandCompanions(resolvedDapur, s, dapurItems);
    const server = companions.find((c) => c.item.code === 'DP-SERVER');
    expect(server).toBeDefined();
    expect(server!.quantity).toBe(6); // ceil(300/50)

    // null pax -> warning, no server
    const sNull = { ...s, pax: null };
    const { companions: c2, warnings } = expandCompanions(resolvedDapur, sNull, dapurItems);
    expect(warnings.some((w) => w.code === 'COMPANION_MISSING_PAX')).toBe(true);
    expect(c2.find((c) => c.item.code === 'DP-SERVER')).toBeUndefined();
  });

  it('companion days = show_days', () => {
    const s = JobSpec.parse({
      ...spec(null, [{ code: 'LX-FS', qty: 1 }]),
      show_dates: ['2027-01-08', '2027-01-09'],
    });
    const { companions } = expandCompanions(resolved(s), s, cat);
    expect(companions.find((c) => c.item.code === 'CRW-FS')!.days).toBe(2);
  });

  it('SND-LA-PKG + LX-FS expand their companion sets', () => {
    const s = spec(1500, [
      { code: 'SND-LA-PKG', qty: 1 },
      { code: 'LX-FS', qty: 4 },
    ]);
    const { companions } = expandCompanions(resolved(s), s, cat);
    const codes = companions.map((c) => c.item.code).sort();
    expect(codes).toEqual(
      ['CON-AUD', 'CRW-AUDIO', 'CRW-CHIEF', 'CRW-FS', 'CRW-HAND', 'PWR-GEN', 'TRN-5T'].sort(),
    );
    expect(companions.find((c) => c.item.code === 'CRW-AUDIO')!.quantity).toBe(2);
    expect(companions.find((c) => c.item.code === 'CRW-HAND')!.quantity).toBe(8);
    expect(companions.find((c) => c.item.code === 'CRW-FS')!.quantity).toBe(4); // per_unit 1×4
  });

  it('LX-MH companions: CON-LX, CRW-LX, RIG-TRUSS', () => {
    const s = spec(1500, [{ code: 'LX-MH', qty: 12 }]);
    const { companions } = expandCompanions(resolved(s), s, cat);
    expect(companions.map((c) => c.item.code).sort()).toEqual(['CON-LX', 'CRW-LX', 'RIG-TRUSS'].sort());
    expect(companions.find((c) => c.item.code === 'CRW-LX')!.quantity).toBe(2); // per_job qty 2
    expect(companions.find((c) => c.item.code === 'RIG-TRUSS')!.quantity).toBe(1);
  });
});
