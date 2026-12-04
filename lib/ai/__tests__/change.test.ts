/**
 * B30 tests — change prompt (verbatim §6.5) + post-validation.
 * Acceptance: s4 fixture → exactly the 3 expected ops.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHANGE_SYSTEM, buildChangeMessages } from '../prompts/change';
import { extractChange, postValidate, ChangeOutput, type ChangeOutput as CO } from '../change';
import { mockProvider } from '../mock';
import { demoAVCatalogue } from '../../engine/__tests__/fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { ChangeOp } from '../../domain/ops';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string): { transcript: string; change_output: CO } =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox', name), 'utf8'));
const s4 = read('s4-change-order.json');

const promptOpts = {
  workspace_name: 'Demo AV Co',
  vertical_label: 'live event AV production (sound, lighting, LED)',
  catalogue: demoAVCatalogue,
  job: MITEC_V1,
  message_date: '2026-12-04',
  message_weekday: 'Friday',
};

describe('change prompt (verbatim §6.5)', () => {
  it('system prompt contains the spec operation list and rules', () => {
    expect(CHANGE_SYSTEM).toContain('You are the change-request module of Setia');
    expect(CHANGE_SYSTEM).toContain('OPERATIONS (use only these):');
    expect(CHANGE_SYSTEM).toContain('- {"op":"add_line","line":{"free_text","item_ref","quantity","size","days","hours","pax","notes","confidence","preset_id":null}}');
    expect(CHANGE_SYSTEM).toContain('- {"op":"remove_line","target":{"line_id"} or {"item_ref"}}');
    expect(CHANGE_SYSTEM).toContain('- {"op":"set_rehearsal","count":integer,"dates":["YYYY-MM-DD",...] or null}');
    expect(CHANGE_SYSTEM).toContain('8. Privacy: never output names, phone numbers, IC numbers or bank details.');
    expect(CHANGE_SYSTEM).toContain('CURRENT JOB (line_id | item_ref | item name | quantity | size | days)');
  });

  it('current job block lists the job lines', () => {
    const msgs = buildChangeMessages({ ...promptOpts, transcript: s4.transcript });
    expect(msgs[0]!.content).toContain('l1 | SND-LA-PKG | Line array sound package');
    expect(msgs[0]!.content).toContain('l6 | LX-FS | Follow-spot | 4');
    expect(msgs[0]!.content).toContain('Show dates: 2026-12-14');
  });

  it('user message wraps the redacted transcript in triple quotes', () => {
    const msgs = buildChangeMessages({ ...promptOpts, transcript: s4.transcript });
    expect(msgs[1]!.content).toContain('TRANSCRIPT:');
    expect(msgs[1]!.content).toContain('"""');
    expect(msgs[1]!.content).toContain('Cancel the 4 follow spots');
  });
});

describe('s4 — mock provider + post-validation', () => {
  it('s4 fixture validates against ChangeOutput schema', () => {
    expect(ChangeOutput.safeParse(s4.change_output).success).toBe(true);
  });

  it('s4 → exactly the 3 expected ops (T5 basis)', async () => {
    const res = await extractChange(s4.transcript, promptOpts, mockProvider);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ops).toHaveLength(3);
    expect(res.held).toHaveLength(0);

    // op 1: remove_line l6
    expect(res.ops[0]!.op).toBe('remove_line');
    expect((res.ops[0] as { target: { line_id: string } }).target).toEqual({ line_id: 'l6' });
    // op 2: set_rehearsal 2, dates null
    expect(res.ops[1]!.op).toBe('set_rehearsal');
    expect((res.ops[1] as { count: number; dates: string[] | null }).count).toBe(2);
    expect((res.ops[1] as { dates: string[] | null }).dates).toBeNull();
    // op 3: add_line TRN-3T qty 1
    expect(res.ops[2]!.op).toBe('add_line');
    expect((res.ops[2] as { line: { item_ref: string; quantity: number } }).line.item_ref).toBe('TRN-3T');
    expect((res.ops[2] as { line: { quantity: number } }).line.quantity).toBe(1);

    // all ops valid against the domain ChangeOp schema
    for (const op of res.ops) expect(() => ChangeOp.parse(op)).not.toThrow();

    // and applying them via the engine works with the demo rules (T5 path)
    const { applyOps } = await import('../../engine/apply-ops');
    const { demoAVRules, demoAVCatalogue } = await import('../../engine/__tests__/fixtures/demo-av');
    const { spec: v2, rejected } = applyOps(
      MITEC_V1,
      res.ops as unknown as Parameters<typeof applyOps>[1],
      demoAVCatalogue,
      demoAVRules,
    );
    expect(rejected).toHaveLength(0);
    expect(v2.show_dates).toEqual(['2026-12-14']);
  });
});

describe('postValidate rules (TECH §6.5)', () => {
  it('unknown line_id with matching item_ref → resolved to the real line', () => {
    const { ops } = postValidate(
      [{ op: 'remove_line', target: { line_id: 'l99', item_ref: 'LX-FS' }, confidence: 0.9, evidence: 'x' }],
      MITEC_V1,
    );
    expect(ops).toHaveLength(1);
    expect((ops[0] as { target: { line_id: string } }).target).toEqual({ line_id: 'l6' });
  });

  it('completely unknown target → held (UNKNOWN_TARGET question)', () => {
    const { ops, held } = postValidate(
      [{ op: 'remove_line', target: { line_id: 'l99' }, confidence: 0.9, evidence: 'x' }],
      MITEC_V1,
    );
    expect(ops).toHaveLength(0);
    expect(held).toHaveLength(1);
  });

  it('add_line with existing item_ref → rewritten as update_line (existing + new)', () => {
    const { ops } = postValidate(
      [{
        op: 'add_line',
        line: { free_text: '2 more handhelds', item_ref: 'MIC-WL-HH', quantity: 2, size: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, preset_id: null },
        confidence: 0.9,
        evidence: 'tambah lagi 2',
      }],
      MITEC_V1,
    );
    expect(ops).toHaveLength(1);
    expect(ops[0]!.op).toBe('update_line');
    expect((ops[0] as { target: { line_id: string } }).target).toEqual({ line_id: 'l2' });
    expect((ops[0] as { set: { quantity?: number } }).set.quantity).toBe(8); // 6 existing + 2
  });

  it('ops with confidence < 0.6 are held', () => {
    const { ops, held } = postValidate(
      [{ op: 'set_pax', pax: 400, confidence: 0.5, evidence: 'maybe 400?' }],
      MITEC_V1,
    );
    expect(ops).toHaveLength(0);
    expect(held).toHaveLength(1);
  });
});

describe('s6 / s7 fixtures', () => {
  it('s6 → set_pax 350', async () => {
    const s6 = read('s6-caterer-change.json');
    const res = await extractChange(s6.transcript, { ...promptOpts, job: MITEC_V1 }, mockProvider);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ops).toHaveLength(1);
    expect(res.ops[0]!.op).toBe('set_pax');
    expect((res.ops[0] as { pax: number }).pax).toBe(350);
  });

  it('s7 → set_show_dates 2026-12-19 (T10 clash beat)', async () => {
    const s7 = read('s7-date-move.json');
    const res = await extractChange(s7.transcript, promptOpts, mockProvider);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ops).toHaveLength(1);
    expect(res.ops[0]!.op).toBe('set_show_dates');
    expect((res.ops[0] as { dates: string[] }).dates).toEqual(['2026-12-19']);
  });
});
