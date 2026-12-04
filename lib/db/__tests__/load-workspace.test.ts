/**
 * B36 tests — pure row→engine mapping (rowsToCatalogue / rowsToRules) and
 * event source tagging. No DB needed; the async loadWorkspace() loader runs
 * in CI/integration with `supabase start` (same skip pattern as rls.test.ts).
 */

import { describe, it, expect } from 'vitest';

import {
  rowsToCatalogue,
  rowsToRules,
  type RateItemRow,
  type TierRow,
  type RuleRow,
  type WorkspaceRow,
} from '../load-workspace';
import { eventSource } from '../source-tag';
import { priceQuote } from '@/lib/engine/pricing';
import { MITEC_V1 } from '@/lib/domain/__tests__/domain.test';
import { demoAVCatalogue, demoAVRules } from '@/lib/engine/__tests__/fixtures/demo-av';

// Fake rows mirroring the Demo AV seed: generated from the engine fixture
// (full 29 items — T1 requires companions expansion across all categories)
const workspace: WorkspaceRow = {
  id: '00000000-0000-0000-0000-000000000001',
  slug: 'demo-av',
  name: 'Demo AV Co',
  vertical: 'av',
  config: {
    categories: [
      { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
      { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
      { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
    ],
  },
};

// engine fixture items → DB RateItemRow shape (the inverse of the mapping)
const fixtureItems = Object.values(demoAVCatalogue.items).sort((a, b) => a.sort_order - b.sort_order);
const items: RateItemRow[] = fixtureItems.map((it) => ({
  code: it.code,
  name: it.name,
  category: it.category,
  unit_type: it.unit_type,
  unit_label: it.unit_label,
  rate_sen: it.rate_sen,
  cost_sen: it.cost_sen,
  tier_basis: it.tier_basis,
  aliases: it.aliases,
  is_package: it.is_package,
  presets: it.presets,
  companions: it.companions,
  rehearsal_applicable: it.rehearsal_applicable,
  ot_eligible: it.ot_eligible,
  sort_order: it.sort_order,
}));
const tiers: TierRow[] = fixtureItems.flatMap((it) =>
  it.tiers.map((t) => ({
    rate_item_code: it.code,
    tier_label: t.label,
    min_value: t.min,
    max_value: t.max,
    rate_sen: t.rate_sen,
    cost_sen: t.cost_sen,
  })),
);

const rules: RuleRow[] = [
  { kind: 'tax', name: 'SST', params: { sst_registered: true, label: 'SST', rate_bps_by_category: { equipment: 600, crew: 800, transport: 800 }, default_rate_bps: 800 } },
  { kind: 'deposit', name: '50% deposit', params: { rate_bps: 5000, basis: 'subtotal', round_to_sen: 1 } },
  { kind: 'rehearsal_day', name: 'Rehearsal', params: { by_category: { equipment: 5000, crew: 10000 }, placement: 'before_show' } },
  { kind: 'minimum_charge', name: 'Minimum job', params: { subtotal_sen: 150000, label: 'Minimum charge', category: 'equipment' } },
  { kind: 'margin_guardrail', name: 'Margin floor', params: { floor_bps: 2500 } },
  { kind: 'overtime', name: 'Crew overtime', params: { crew_day_hours: 10, ot_item_code: 'CRW-OT', ot_cost_per_hour_sen: 4500 } },
];

describe('rowsToCatalogue (pure mapping)', () => {
  const catalogue = rowsToCatalogue(workspace, items, tiers, []);

  it('maps items with categories, labels and order', () => {
    expect(catalogue.categoryLabels).toEqual({ equipment: 'Equipment', crew: 'Crew', transport: 'Transport' });
    expect(catalogue.categoryOrder).toEqual({ equipment: 1, crew: 2, transport: 3 });
    expect(catalogue.crewCategories).toEqual(['crew']);
    expect(Object.keys(catalogue.items)).toHaveLength(29); // full Demo AV rate card
  });

  it('maps tiers sorted by min', () => {
    expect(catalogue.items['SND-LA-PKG']!.tiers.map((t) => t.rate_sen)).toEqual([350000, 650000, 1200000, 1800000]);
    expect(catalogue.items['LED-P48']!.tiers.map((t) => t.label)).toEqual(['A', 'B', 'C']);
  });

  it('keeps presets and companions as jsonb objects', () => {
    expect(catalogue.items['LED-P48']!.presets[0]!.size).toEqual({ width_m: 6, height_m: 3.5 });
    expect(catalogue.items['SND-LA-PKG']!.companions).toHaveLength(6); // full fixture (console, crew×3, genset, truck)
  });

  it('bigint sen → number (no float money)', () => {
    expect(typeof catalogue.items['MIC-WL-HH']!.rate_sen).toBe('number');
    expect(catalogue.items['MIC-WL-HH']!.rate_sen).toBe(15000);
  });

  it('rows → catalogue + rules → priceQuote(MITEC_V1) = T1 totals (B36 acceptance, pure)', () => {
    const ruleSet = rowsToRules(rules);
    const result = priceQuote({ spec: MITEC_V1, catalogue, rules: ruleSet, payments_sen: [] });
    expect(result.totals.subtotal_sen).toBe(4_500_000);
    expect(result.totals.tax_sen).toBe(290_000);
    expect(result.totals.total_sen).toBe(4_790_000);
    expect(result.totals.deposit_required_sen).toBe(2_250_000);
  });

  it('null tier_basis / aliases survive as engine defaults', () => {
    expect(catalogue.items['MIC-WL-HH']!.tier_basis).toBeNull();
    expect(catalogue.items['MIC-WL-HH']!.aliases).toEqual(demoAVCatalogue.items['MIC-WL-HH']!.aliases);
  });

  it('unseen categories are appended with default labels', () => {
    const ws: WorkspaceRow = { ...workspace, config: { categories: [] } };
    const cat = rowsToCatalogue(ws, items, tiers, []);
    expect(cat.categoryLabels.equipment).toBe('equipment');
    expect(cat.crewCategories).toContain('crew');
  });
});

describe('rowsToRules (pure mapping)', () => {
  it('maps every rule kind to the RuleSet shape', () => {
    const ruleSet = rowsToRules(rules);
    expect(ruleSet.tax!.rate_bps_by_category).toEqual(demoAVRules.tax!.rate_bps_by_category);
    expect(ruleSet.deposit).toEqual(demoAVRules.deposit);
    expect(ruleSet.rehearsal!.by_category).toEqual({ equipment: 5000, crew: 10000 });
    expect(ruleSet.surcharges).toEqual([]);
    expect(ruleSet.margin!.floor_bps).toBe(2500);
  });
  it('missing rules → null fields (engine handles)', () => {
    const ruleSet = rowsToRules([]);
    expect(ruleSet.tax).toBeNull();
    expect(ruleSet.multiDay).toBeNull();
    expect(ruleSet.overtime).toBeNull();
  });
});

describe('eventSource tagging (TECH §11.6)', () => {
  it('sandbox → judge_sandbox', () => {
    expect(eventSource({ isSandbox: true, isDemoWorkspace: false, actorIsTeam: true, revoiced: false })).toBe('judge_sandbox');
  });
  it('demo workspace → seed', () => {
    expect(eventSource({ isSandbox: false, isDemoWorkspace: true, actorIsTeam: true, revoiced: false })).toBe('seed');
  });
  it('re-voiced real note → real_revoiced', () => {
    expect(eventSource({ isSandbox: false, isDemoWorkspace: false, actorIsTeam: false, revoiced: true })).toBe('real_revoiced');
  });
  it('team member → team_test', () => {
    expect(eventSource({ isSandbox: false, isDemoWorkspace: false, actorIsTeam: true, revoiced: false })).toBe('team_test');
  });
  it('everyone else → real_user', () => {
    expect(eventSource({ isSandbox: false, isDemoWorkspace: false, actorIsTeam: false, revoiced: false })).toBe('real_user');
  });
});

// engine catalogue shape guard: mapping produces a valid engine input
describe('mapped catalogue equals engine expectations', () => {
  it('moving head maps to a plain item identical to the fixture shape', () => {
    const cat = rowsToCatalogue(workspace, items, tiers, []);
    expect(cat.items['LX-MH']!.unit_label).toBe(demoAVCatalogue.items['LX-MH']!.unit_label);
    expect(cat.items['LX-MH']!.rate_sen).toBe(demoAVCatalogue.items['LX-MH']!.rate_sen);
  });
});
