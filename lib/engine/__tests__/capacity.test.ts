import { describe, it, expect } from 'vitest';
import { checkCapacity } from '../capacity';
import { priceQuote } from '../pricing';
import { applyOps } from '../apply-ops';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from './fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules, demoDapurInventory, demoDapurAllocations } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { ChangeOp } from '../../domain/ops';

// T10 — clash: 12 of 16 moving lights
describe('T10 — clash on 19 Dec', () => {
  it('full message and roll-up exact', () => {
    const { spec } = applyOps(MITEC_V1, [
      { op: 'set_show_dates', dates: ['2026-12-19'], evidence: 'tukar ke Sabtu', confidence: 0.9 } as ChangeOp,
    ], demoAVCatalogue, demoAVRules);
    const r = priceQuote({ spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: demoAVCatalogue,
      inventory: demoAVInventory,
      allocations: demoAVAllocations, // EXCLUDING this job's own booking
    });

    const mh = report.rows.find((row) => row.inventory_code === 'LX-MH' && row.date === '2026-12-19')!;
    expect(mh.owned).toBe(16);
    expect(mh.allocated_confirmed).toBe(12);
    expect(mh.needed).toBe(12);
    expect(mh.available).toBe(4);
    expect(mh.shortfall).toBe(8);
    expect(mh.status).toBe('clash');
    expect(mh.blocking_bookings).toEqual(['KLCC corporate gala (Client K)']);

    const item = report.items.find((i) => i.inventory_code === 'LX-MH')!;
    expect(item.max_shortfall).toBe(8);
    expect(item.subrent).toEqual({
      quantity: 8,
      unit_cost_sen: 18000,
      total_cost_sen: 144000,
      supplier_label: 'Partner rental (KL)',
    });
    expect(item.message).toBe(
      'This job needs 12 × Moving head; 12 of 16 are booked (KLCC corporate gala (Client K)) on 19 Dec 2026, so only 4 are free. Sub-rent 8? Est. cost RM1,440.00.',
    );
    expect(report.has_clash).toBe(true);
    // only one item with subrent
    expect(report.items.filter((i) => i.subrent !== null)).toHaveLength(1);

    // Other rows on 19 Dec: LA-SYS tight (1+1 of 2), LX-FS tight (4 of 4),
    // CON-LX tight (1+1 of 2), TRUCK-5T tight (1 of 1); MIC-HH ok (8+6 of 16,
    // spare 2 = threshold 2 → not below); LED-P48 ok (21+21 of 48).
    const row = (code: string) => report.rows.find((r2) => r2.inventory_code === code && r2.date === '2026-12-19')!;
    expect(row('LA-SYS')!.status).toBe('tight');
    expect(row('LX-FS')!.status).toBe('tight');
    expect(row('CON-LX')!.status).toBe('tight');
    expect(row('TRUCK-5T')!.status).toBe('tight');
    expect(row('MIC-HH')!.status).toBe('ok');
    expect(row('LED-P48')!.status).toBe('ok');
  });
});

// T11 — no clash on original date, tight during rehearsal
describe('T11 — v2 on 14 Dec with rehearsal 12–13', () => {
  it('rehearsal-date tightness, no clash', () => {
    const { spec } = applyOps(MITEC_V1, [
      { op: 'remove_line', target: { line_id: 'l6' }, evidence: '', confidence: 1 } as ChangeOp,
      { op: 'set_rehearsal', count: 2, dates: null, evidence: '', confidence: 1 } as ChangeOp,
      {
        op: 'add_line',
        line: { item_ref: 'TRN-3T', free_text: 'lorry', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1 },
        evidence: '',
        confidence: 1,
      } as ChangeOp,
    ], demoAVCatalogue, demoAVRules);
    const r = priceQuote({ spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: demoAVCatalogue,
      inventory: demoAVInventory,
      allocations: demoAVAllocations,
    });

    // LX-MH on 12 & 13 Dec: allocated 4 (Shah Alam wedding), needed 12, owned 16 → available 12, shortfall 0, tight (spare 0)
    for (const d of ['2026-12-12', '2026-12-13']) {
      const row = report.rows.find((r2) => r2.inventory_code === 'LX-MH' && r2.date === d)!;
      expect(row.allocated_confirmed).toBe(4);
      expect(row.needed).toBe(12);
      expect(row.available).toBe(12);
      expect(row.shortfall).toBe(0);
      expect(row.status).toBe('tight');
    }

    // CON-AUD on 12–13: allocated 1, needed 1, owned 2 → tight
    for (const d of ['2026-12-12', '2026-12-13']) {
      expect(report.rows.find((r2) => r2.inventory_code === 'CON-AUD' && r2.date === d)!.status).toBe('tight');
    }

    // LED-P48, MIC-HH, LA-SYS, VID-PROC, CON-LX, TRUSS-SET on 12–13 → ok
    for (const code of ['LED-P48', 'MIC-HH', 'LA-SYS', 'VID-PROC', 'CON-LX', 'TRUSS-SET']) {
      for (const d of ['2026-12-12', '2026-12-13']) {
        const row = report.rows.find((r2) => r2.inventory_code === code && r2.date === d);
        if (row) expect(row.status, `${code} ${d}`).toBe('ok');
      }
    }

    // On 14 Dec only single vehicles TRUCK-5T and LORRY-3T are tight (1 of 1); everything else ok
    const rows14 = report.rows.filter((r2) => r2.date === '2026-12-14');
    for (const row of rows14) {
      if (row.inventory_code === 'TRUCK-5T' || row.inventory_code === 'LORRY-3T') {
        expect(row.status).toBe('tight');
      } else {
        expect(row.status, `${row.inventory_code} on 14 Dec`).toBe('ok');
      }
    }

    expect(report.has_clash).toBe(false);
  });
});

// T13 capacity — kitchen tight/clash
describe('T13 capacity — Demo Dapur kitchen', () => {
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
      { id: 'l1', item_ref: 'DP-NM-A', free_text: '', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      { id: 'l2', item_ref: 'DP-AIR', free_text: '', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      { id: 'l3', item_ref: 'DP-KHEMAH', free_text: '', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
    ],
  };

  it('350 pax (T13 v2): owned 600, allocated 200, needed 350 → available 400, spare 50 < 60 → tight', () => {
    const spec350 = { ...KENDURI_V1, pax: 350 };
    const r = priceQuote({ spec: spec350, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: demoDapurInventory,
      allocations: demoDapurAllocations,
    });
    const kitchen = report.rows.find((row) => row.inventory_code === 'DP-KITCHEN')!;
    expect(kitchen.owned).toBe(600);
    expect(kitchen.allocated_confirmed).toBe(200);
    expect(kitchen.needed).toBe(350);
    expect(kitchen.available).toBe(400);
    expect(kitchen.status).toBe('tight');
  });

  it('450 pax: clash, shortfall 50, subrent null → "No sub-rental source set."', () => {
    const spec450 = { ...KENDURI_V1, pax: 450 };
    const r = priceQuote({ spec: spec450, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [] });
    const report = checkCapacity({
      result: r,
      catalogue: demoDapurCatalogue,
      inventory: demoDapurInventory,
      allocations: demoDapurAllocations,
    });
    const kitchen = report.rows.find((row) => row.inventory_code === 'DP-KITCHEN')!;
    expect(kitchen.available).toBe(400);
    expect(kitchen.shortfall).toBe(50);
    expect(kitchen.status).toBe('clash');
    const item = report.items.find((i) => i.inventory_code === 'DP-KITCHEN')!;
    expect(item.subrent).toBeNull();
    expect(item.message.endsWith('No sub-rental source set.')).toBe(true);
  });
});
