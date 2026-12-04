import { describe, it, expect } from 'vitest';
import { diffQuotes } from '../diff';
import { priceQuote } from '../pricing';
import { applyOps } from '../apply-ops';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { ChangeOp } from '../../domain/ops';
import { formatRM } from '../money';

const cat = demoAVCatalogue;

function v1() {
  return priceQuote({ spec: MITEC_V1, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
}

function v2() {
  const ops: ChangeOp[] = [
    { op: 'remove_line', target: { line_id: 'l6' }, evidence: 'Cancel the 4 follow spots', confidence: 0.95 },
    { op: 'set_rehearsal', count: 2, dates: null, evidence: 'tambah 2 hari rehearsal', confidence: 0.9 },
    {
      op: 'add_line',
      line: { item_ref: 'TRN-3T', free_text: '3-ton lorry on standby', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.95 },
      evidence: '3-ton lorry',
      confidence: 0.95,
    },
  ];
  const { spec } = applyOps(MITEC_V1, ops, cat, demoAVRules);
  return priceQuote({ spec, catalogue: cat, rules: demoAVRules, payments_sen: [2250000] });
}

// T6 — diff v1 → v2
describe('T6 — diff v1 → v2', () => {
  const before = v1();
  const after = v2();
  const d = diffQuotes(before, after);

  it('removed: LX-FS (−240,000), CRW-FS (−120,000); added: TRN-3T, REH:equipment, REH:crew; changed: none; unchanged 17', () => {
    const removed = d.lines.filter((l) => l.change === 'removed').map((l) => l.key);
    const added = d.lines.filter((l) => l.change === 'added').map((l) => l.key);
    expect(removed.sort()).toEqual(['CRW-FS', 'LX-FS']);
    expect(added.sort()).toEqual(['REH:crew', 'REH:equipment', 'TRN-3T']);
    expect(d.lines.filter((l) => l.change === 'changed')).toHaveLength(0);
    expect(d.unchanged_count).toBe(17);
  });

  it('removed amounts: LX-FS −240,000, CRW-FS −120,000', () => {
    const fs = d.lines.find((l) => l.key === 'LX-FS')!;
    expect(fs.before!.amount_sen).toBe(240000);
    expect(fs.after).toBeNull();
    expect(fs.amount_delta_sen).toBe(-240000);
    const crw = d.lines.find((l) => l.key === 'CRW-FS')!;
    expect(crw.amount_delta_sen).toBe(-120000);
  });

  it('totals reconcile to the sen: v1 + Σ changes = v2', () => {
    const sumDeltas = d.lines.reduce((a, l) => a + l.amount_delta_sen, 0);
    expect(sumDeltas).toBe(3510000); // subtotal delta
    expect(d.totals.subtotal_sen!.delta).toBe(3510000);
    expect(d.totals.tax_sen!.delta).toBe(229000);
    expect(d.totals.total_sen!.delta).toBe(3739000);
    // reconciliation: Σ line deltas = subtotal delta; + tax delta = total delta
    expect(sumDeltas + d.totals.tax_sen!.delta).toBe(d.totals.total_sen!.delta);
  });

  it('totals before/after values exact', () => {
    expect(d.totals.subtotal_sen).toEqual({ before: 4500000, after: 8010000, delta: 3510000 });
    expect(d.totals.tax_sen).toEqual({ before: 290000, after: 519000, delta: 229000 });
    expect(d.totals.total_sen).toEqual({ before: 4790000, after: 8529000, delta: 3739000 });
    expect(d.totals.deposit_required_sen).toEqual({ before: 2250000, after: 4005000, delta: 1755000 });
    expect(d.totals.amount_paid_sen).toEqual({ before: 2250000, after: 2250000, delta: 0 });
    expect(d.totals.deposit_outstanding_sen).toEqual({ before: 0, after: 1755000, delta: 1755000 });
    expect(d.totals.balance_due_sen).toEqual({ before: 2540000, after: 6279000, delta: 3739000 });
  });

  it('gear: LX-FS 4→0, TRN-3T 0→1', () => {
    const fs = d.gear.find((g) => g.code === 'LX-FS')!;
    expect(fs).toEqual({ code: 'LX-FS', name: 'Follow-spot', before: 4, after: 0, delta: -4 });
    const lorry = d.gear.find((g) => g.code === 'TRN-3T')!;
    expect(lorry).toEqual({ code: 'TRN-3T', name: '3-ton lorry on standby', before: 0, after: 1, delta: 1 });
  });

  it('crew person-days: CRW-FS 4→0; CRW-AUDIO 2→6; CRW-LX 2→6; CRW-LED 2→6; CRW-CHIEF 1→3', () => {
    const crew = (code: string) => d.crew.find((c) => c.code === code)!;
    expect(crew('CRW-FS')).toMatchObject({ before_person_days: 4, after_person_days: 0 });
    expect(crew('CRW-AUDIO')).toMatchObject({ before_person_days: 2, after_person_days: 6 });
    expect(crew('CRW-LX')).toMatchObject({ before_person_days: 2, after_person_days: 6 });
    expect(crew('CRW-LED')).toMatchObject({ before_person_days: 2, after_person_days: 6 });
    expect(crew('CRW-CHIEF')).toMatchObject({ before_person_days: 1, after_person_days: 3 });
  });

  it('dates: rehearsal [] → 12–13 Dec', () => {
    expect(d.dates.rehearsal_before).toEqual([]);
    expect(d.dates.rehearsal_after).toEqual(['2026-12-12', '2026-12-13']);
    expect(d.dates.show_before).toEqual(['2026-12-14']);
    expect(d.dates.show_after).toEqual(['2026-12-14']);
  });

  it('summary contains the signature phrases', () => {
    expect(d.summary).toContain('−4 Follow-spot');
    expect(d.summary).toContain('+2 rehearsal days');
    expect(d.summary).toContain('+1 3-ton lorry');
    expect(d.summary).toContain('balance due +RM37,390.00');
  });

  it('line ordering: removed, changed, added', () => {
    const changes = d.lines.map((l) => l.change);
    const firstAdded = changes.indexOf('added');
    const lastRemovedOrChanged = Math.max(changes.lastIndexOf('removed'), changes.lastIndexOf('changed'));
    if (firstAdded !== -1 && lastRemovedOrChanged !== -1) {
      expect(firstAdded).toBeGreaterThan(lastRemovedOrChanged);
    }
  });
});

// T18 — diff unchanged
describe('T18 — diff unchanged', () => {
  it('r vs r: empty lines, zero deltas, "No changes"', () => {
    const r = v1();
    const d = diffQuotes(r, r);
    expect(d.lines).toEqual([]);
    expect(d.unchanged_count).toBe(r.lines.length);
    for (const t of Object.values(d.totals)) {
      expect(t!.delta).toBe(0);
    }
    expect(d.summary).toBe('No changes');
    expect(d.summary_ms).toBe('Tiada perubahan');
  });
});
