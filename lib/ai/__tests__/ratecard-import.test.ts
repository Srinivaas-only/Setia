/**
 * B32 tests — CSV rate-card import (lib/ai/ratecard-import.ts).
 * Acceptance (BUILD_PLAN): importing the Demo AV data exported to CSV
 * reproduces T1 totals.
 */

import { describe, it, expect } from 'vitest';

import { parseRM, parseCsv, buildCatalogueFromCsvs, catalogueToCsvs } from '../ratecard-import';
import { demoAVCatalogue, demoAVRules, demoAVInventory } from '../../engine/__tests__/fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { priceQuote } from '../../engine/pricing';

describe('parseRM (TECH §6.8)', () => {
  it('RM strings → sen exactly', () => {
    expect(parseRM('RM1,234.50')).toBe(123450);
    expect(parseRM('1,234.50')).toBe(123450);
    expect(parseRM('9.50')).toBe(950);
    expect(parseRM('0.05')).toBe(5);
    expect(parseRM('RM 3,500')).toBe(350000);
  });
  it('empty / null → null', () => {
    expect(parseRM('')).toBeNull();
    expect(parseRM(undefined)).toBeNull();
    expect(parseRM('-')).toBeNull();
  });
  it('non-numeric → null (never NaN money)', () => {
    expect(parseRM('abc')).toBeNull();
  });
});

describe('CSV round-trip: Demo AV → CSV → import (B32 acceptance)', () => {
  const csvsText = catalogueToCsvs(demoAVCatalogue, demoAVRules, demoAVInventory);

  it('export produces parseable CSVs with the template headers', () => {
    expect(csvsText.items).toContain('code,name,category,unit_type,unit_label,rate,cost,aliases,is_package,tier_basis,rehearsal_applicable,ot_eligible,presets,sort_order');
    expect(csvsText.items).toContain('SND-LA-PKG');
    expect(csvsText.tiers).toContain('code,tier_label,min,max,rate,cost');
    expect(csvsText.rules).toContain('kind,name,params_json');
  });

  it('header aliases are tolerated (kod/harga/nama)', () => {
    const aliased = parseCsv('kod,nama,kategori,harga\nTEST-1,Test item,equipment,RM10.00\n');
    expect(aliased[0]!.code).toBe('TEST-1');
    expect(aliased[0]!.name).toBe('Test item');
    expect(aliased[0]!.category).toBe('equipment');
    expect(aliased[0]!.rate).toBe('RM10.00');
  });

  it('importing the exported CSVs reproduces T1 totals (RM47,900.00)', () => {
    const csvs = {
      items: parseCsv(csvsText.items),
      tiers: parseCsv(csvsText.tiers),
      companions: parseCsv(csvsText.companions),
      inventory: parseCsv(csvsText.inventory),
      inventoryLinks: parseCsv(csvsText['inventory-links']),
      rules: parseCsv(csvsText.rules),
    };
    const { catalogue, rules, inventory } = buildCatalogueFromCsvs(csvs);

    // structural round-trip: same item codes, same tier rates
    expect(Object.keys(catalogue.items).sort()).toEqual(Object.keys(demoAVCatalogue.items).sort());
    expect(catalogue.items['SND-LA-PKG']!.tiers.map((t) => t.rate_sen)).toEqual([350000, 650000, 1200000, 1800000]);
    expect(catalogue.items['LED-P48']!.tiers.map((t) => t.rate_sen)).toEqual([18000, 15000, 13000]);
    expect(inventory).toHaveLength(19);
    // SST per-category rates survive the round trip
    expect(rules.tax!.rate_bps_by_category).toEqual(demoAVRules.tax!.rate_bps_by_category);
    expect(rules.deposit).toEqual(demoAVRules.deposit);

    // T1: subtotal 4,500,000 / tax 290,000 / total 4,790,000 / deposit 2,250,000
    const result = priceQuote({ spec: MITEC_V1, catalogue, rules, payments_sen: [] });
    expect(result.totals.subtotal_sen).toBe(4_500_000);
    expect(result.totals.tax_sen).toBe(290_000);
    expect(result.totals.total_sen).toBe(4_790_000);
    expect(result.totals.deposit_required_sen).toBe(2_250_000);
    void inventory;
  });
});

// ---------------------------------------------------------------------------
// B78: single-file CSV → ImportProposal

import { buildImportProposalFromCsv } from '../ratecard-import';

describe('buildImportProposalFromCsv (B78)', () => {
  const DEMO_CSV = [
    'name,rate,category,unit,code',
    'Wireless handheld mic,150.00,equipment,pcs,MIC-WL-HH',
    'Follow-spot,60.00,equipment,pcs,LX-FS',
  ].join('\n');

  it('proposes items with sen rates and clean flags', () => {
    const p = buildImportProposalFromCsv(DEMO_CSV);
    expect(p.items).toHaveLength(2);
    expect(p.items[0]!.name).toBe('Wireless handheld mic');
    expect(p.items[0]!.rate_sen).toBe(15_000);
    expect(p.items[0]!.needs_review).toBe(false);
    expect(p.warnings).toEqual([]);
  });

  it('flags rows missing a rate or name as needs_review with warnings', () => {
    const p = buildImportProposalFromCsv('name,rate\nBroken mic,\n,250.00');
    expect(p.items[0]!.needs_review).toBe(true);
    expect(p.items[1]!.needs_review).toBe(true);
    expect(p.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('header aliases (price / unit_rate) are understood', () => {
    const p = buildImportProposalFromCsv('item,price\nSpeaker,1200.00');
    expect(p.items[0]!.rate_sen).toBe(120_000);
  });

  it('duplicate codes get suffixed and flagged', () => {
    const p = buildImportProposalFromCsv('code,name,rate\nA,Mic,100\nA,Other mic,200');
    expect(p.items[1]!.code).toBe('A-2');
    expect(p.items[1]!.needs_review).toBe(true);
  });

  it('empty input → no items + warning', () => {
    const p = buildImportProposalFromCsv('name,rate\n');
    expect(p.items).toHaveLength(0);
    expect(p.warnings.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// B79: photo import via vision — mock provider drives the extraction

import { extractRatecardFromImage, itemCodeFromName } from '../ratecard-import';
import type { AIProvider } from '../provider';

const visionProvider = (json: string): AIProvider => ({
  name: 'fake-vision',
  capabilities: { asr: false, vision: true, jsonMode: true, acceptsAudio: [] },
  transcribe: async () => { throw new Error('unused'); },
  complete: async () => ({ text: json }),
  completeVision: async () => ({ text: json }),
});

describe('extractRatecardFromImage (B79)', () => {
  it('converts vision output to a proposal; EVERY row needs_review', async () => {
    const json = JSON.stringify({
      items: [
        { name: 'Wireless mic', price_rm: '150.00', unit_type: 'per_day', unit_label: 'pcs', source_text: 'Wireless mic 150.00' },
        { name: 'Line array', price_rm: 'RM3,500.00', unit_type: 'per_day', unit_label: 'set', source_text: 'Line array RM3,500' },
      ],
      inventory: [{ name: 'Mic', quantity: 12 }],
      rules_guess: [],
    });
    const res = await extractRatecardFromImage({ bytes: new Uint8Array([1]), mime: 'image/jpeg' }, visionProvider(json));
    expect('error' in res).toBe(false);
    if ('error' in res) return;
    expect(res.items).toHaveLength(2);
    expect(res.items.every((i) => i.needs_review)).toBe(true); // §6.8: EVERY row
    expect(res.items[0]!.rate_sen).toBe(15_000);
    expect(res.items[1]!.rate_sen).toBe(350_000);
    expect(res.items[0]!.code).toMatch(/^[A-Z0-9-]{2,20}$/);
    expect(res.inventory).toHaveLength(1);
    expect(res.inventory[0]!.quantity_owned).toBe(12);
  });

  it('flags unparsable prices in warnings, keeps the row', async () => {
    const json = JSON.stringify({ items: [{ name: 'Mystery item', price_rm: 'call us' }], inventory: [], rules_guess: [] });
    const res = await extractRatecardFromImage({ bytes: new Uint8Array([1]), mime: 'image/jpeg' }, visionProvider(json));
    expect('error' in res).toBe(false);
    if ('error' in res) return;
    expect(res.items[0]!.rate_sen).toBe(0);
    expect(res.warnings.length).toBe(1);
  });

  it('no vision capability → VISION_FAILED', async () => {
    const res = await extractRatecardFromImage(
      { bytes: new Uint8Array([1]), mime: 'image/jpeg' },
      { name: 'no-vision', capabilities: { asr: false, vision: false, jsonMode: false, acceptsAudio: [] }, transcribe: async () => ({ text: '', language: null, segments: [], provider: 'x', duration_s: null }), complete: async () => ({ text: '' }) },
    );
    expect('error' in res).toBe(true);
  });
});

describe('itemCodeFromName (B79)', () => {
  it('slugifies, uppercases, caps at 20 chars', () => {
    const taken = new Set<string>();
    expect(itemCodeFromName('Wireless Handheld Mic', taken)).toBe('WIRELESS-HANDHELD-MI');
    expect(itemCodeFromName('PA system (big)', taken)).toBe('PA-SYSTEM-BIG');
  });
  it('uniquifies duplicates', () => {
    const taken = new Set<string>();
    const a = itemCodeFromName('Mic', taken);
    const b = itemCodeFromName('Mic', taken);
    expect(a).not.toBe(b);
  });
});
