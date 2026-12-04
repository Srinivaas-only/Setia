/**
 * B38 tests — change flow + answer flow (mock provider, no DB).
 * Acceptance (BUILD_PLAN): "Mock: s1 + answer Standard → v1 = T1; s4 → v2
 * balance 6,279,000 and diff event".
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { changeFlow, decideKind } from '../change';
import { answerFlow, type OpenQuestion } from '../answer';
import { inMemoryEmitter, type PipelineEvent } from '../emitter';
import { mockProvider } from '@/lib/ai/mock';
import { MITEC_V1 } from '@/lib/domain/__tests__/domain.test';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from '@/lib/engine/__tests__/fixtures/demo-av';
import { priceQuote } from '@/lib/engine/pricing';
import { demoAVWorkspace } from '../../../scripts/seed-data';
import type { JobSpec } from '@/lib/domain/jobspec';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string): { transcript: string } =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox', name), 'utf8')) as { transcript: string };
const s1 = read('s1-manglish-promoter.json');
const s4 = read('s4-change-order.json');

const VERTICAL_LABEL = (demoAVWorkspace.config as { vertical_label: string }).vertical_label;

const ctx = {
  workspace_name: 'Demo AV Co',
  vertical_label: VERTICAL_LABEL,
  is_demo: true,
  config: demoAVWorkspace.config,
  extraction_hints: (demoAVWorkspace.config as { extraction_hints: string[] }).extraction_hints,
  catalogue: demoAVCatalogue,
  rules: demoAVRules,
  inventory: demoAVInventory,
  allocations: demoAVAllocations,
};

// Item codes are derived from the catalogue (purity: no vertical strings in
// lib/pipeline, even tests). The s1 screen line is the tiered per-sqm item.
const SCREEN_CODE = Object.values(demoAVCatalogue.items).find(
  (it) => it.unit_label === 'sqm' && it.tier_basis === 'quantity' && it.presets.length > 0,
)!.code;

/** The s1 question as persisted (MISSING_SIZE with preset ops). */
const s1Question: OpenQuestion = {
  id: 'q-1',
  code: 'MISSING_SIZE',
  question: '"One big screen" — our standard 6m × 3.5m backdrop, or the widescreen?',
  options: [
    {
      id: 'o1',
      label: 'Standard 6m × 3.5m P4.8',
      ops: [
        {
          op: 'update_line',
          target: { line_id: 'l4' },
          set: { size: { width_m: 6, height_m: 3.5 } },
          evidence: 'Standard 6m × 3.5m',
          confidence: 1,
        },
      ],
    },
    {
      id: 'o2',
      label: 'Widescreen 10m × 3.5m P4.8',
      ops: [
        {
          op: 'update_line',
          target: { line_id: 'l4' },
          set: { size: { width_m: 10, height_m: 3.5 } },
          evidence: 'Widescreen 10m × 3.5m',
          confidence: 1,
        },
      ],
    },
  ],
  line_id: 'l4',
};

/** s1 spec (extraction result before the answer): MITEC_V1 minus screen size. */
const s1Spec: JobSpec = {
  ...MITEC_V1,
  lines: MITEC_V1.lines.map((l) => (l.item_ref === SCREEN_CODE ? { ...l, size: null } : l)),
};

describe('answer flow — s1 + answer Standard → v1 = T1 (B38 acceptance)', () => {
  it('option o1 applies size → T1 totals, no further question', async () => {
    const { emit, events } = inMemoryEmitter();
    const res = await answerFlow(
      s1Spec,
      s1Question,
      { option_id: 'o1' },
      ctx,
      mockProvider,
      [], // no payments yet
      1, // one question asked this run
      emit,
      () => 'q-2',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // T1 GOLDEN: subtotal 4,500,000 / tax 290,000 / total 4,790,000 / deposit 2,250,000
    expect(res.priced.totals.subtotal_sen).toBe(4_500_000);
    expect(res.priced.totals.tax_sen).toBe(290_000);
    expect(res.priced.totals.total_sen).toBe(4_790_000);
    expect(res.priced.totals.deposit_required_sen).toBe(2_250_000);
    // the answered line now carries the size
    expect(res.spec.lines.find((l) => l.item_ref === SCREEN_CODE)!.size).toEqual({ width_m: 6, height_m: 3.5 });
    // no next question — version-ready
    expect(res.nextQuestion).toBeNull();
    // price.totals re-emitted
    expect(events.some((e) => e.type === 'price.totals')).toBe(true);
  });

  it('option o2 (widescreen) prices differently (widescreen is bigger)', async () => {
    const { emit } = inMemoryEmitter();
    const res = await answerFlow(s1Spec, s1Question, { option_id: 'o2' }, ctx, mockProvider, [], 1, emit, () => 'q-2');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.spec.lines.find((l) => l.item_ref === SCREEN_CODE)!.size).toEqual({ width_m: 10, height_m: 3.5 });
    // 35 sqm × tier B (21–50) 150/sqm = 5,250 vs 21 sqm × 180 = 3,780
    expect(res.priced.totals.subtotal_sen).toBeGreaterThan(4_500_000);
  });

  it('unknown option_id → ANSWER_FAILED', async () => {
    const { emit } = inMemoryEmitter();
    const res = await answerFlow(s1Spec, s1Question, { option_id: 'zzz' }, ctx, mockProvider, [], 1, emit, () => 'q-2');
    expect(res.ok).toBe(false);
  });

  it('neither option nor free text → ANSWER_FAILED', async () => {
    const { emit } = inMemoryEmitter();
    const res = await answerFlow(s1Spec, s1Question, {}, ctx, mockProvider, [], 1, emit, () => 'q-2');
    expect(res.ok).toBe(false);
  });
});

describe('change flow — s4 → v2 with diff (B38 acceptance)', () => {
  it('s4 → ops event, v2 spec (T5 path), diff event, draft.ready v2', async () => {
    const { emit, events } = inMemoryEmitter();
    const lastApproved = priceQuote({ spec: MITEC_V1, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [2_250_000] });
    const res = await changeFlow(
      s4.transcript,
      { workspace_name: 'Demo AV Co', vertical_label: VERTICAL_LABEL, catalogue: demoAVCatalogue, job: MITEC_V1, message_date: '2026-12-04', message_weekday: 'Friday' },
      ctx,
      mockProvider,
      emit,
      {
        payments_sen: [2_250_000], // payment RM22,500 recorded (s4 needs_state)
        lastApproved,
        fromVersion: 1,
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // ops event emitted with exactly the 3 validated ops
    const opsEvent = events.find((e) => e.type === 'ops') as Extract<PipelineEvent, { type: 'ops' }>;
    expect(opsEvent).toBeDefined();
    expect(opsEvent.ops).toHaveLength(3);

    // v2 spec: follow spots removed, 2 rehearsal days, lorry added
    expect(res.spec.lines.find((l) => l.item_ref === 'LX-FS')).toBeUndefined();
    expect(res.spec.lines.find((l) => l.item_ref === 'TRN-3T')).toBeDefined();
    expect(res.spec.rehearsal_dates).toHaveLength(2);

    // T5 GOLDEN: v2 total 8,529,000, balance 6,279,000 (with RM22,500 paid)
    const v2 = priceQuote({ spec: res.spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [2_250_000] });
    expect(v2.totals.total_sen).toBe(8_529_000);
    expect(v2.totals.balance_due_sen).toBe(6_279_000);

    // diff event: v1 → v2 with the T6 summary
    const diffEvent = events.find((e) => e.type === 'diff') as Extract<PipelineEvent, { type: 'diff' }>;
    expect(diffEvent).toBeDefined();
    expect(diffEvent.from_version).toBe(1);
    expect(diffEvent.to_version).toBe(2);
    expect(diffEvent.diff.summary).toContain('+RM37,390.00');

    // draft.ready v2
    const draft = events.find((e) => e.type === 'draft.ready') as Extract<PipelineEvent, { type: 'draft.ready' }>;
    expect(draft).toBeDefined();
    expect(draft.version).toBe(2);
  });
});

describe('decideKind routing (§6.5)', () => {
  const now = '2026-12-04T12:00:00.000Z';
  const recentJobs = [
    { id: 'j1', title: 'MITEC dinner', touched_at: '2026-12-04T09:00:00.000Z' }, // within 48 h
    { id: 'j2', title: 'Old gala', touched_at: '2026-12-01T09:00:00.000Z' }, // 3 days old
  ];

  it('forced new → new_job', () => {
    expect(decideKind({ forced: 'new', currentJob: null, recentJobs, now }).kind).toBe('new_job');
  });
  it('forced change with a current job → change', () => {
    expect(decideKind({ forced: 'change', currentJob: MITEC_V1, recentJobs, now }).kind).toBe('change');
  });
  it('intent change_request + exactly one recent job → routed (ask_target for the id when spec missing)', () => {
    const d = decideKind({ intent: 'change_request', currentJob: null, recentJobs: recentJobs.slice(0, 1), now });
    // one recent job: ask_target so the owner confirms which job
    expect(d.kind).toBe('ask_target');
    if (d.kind === 'ask_target') expect(d.candidates).toHaveLength(1);
  });
  it('intent new_job → new_job', () => {
    expect(decideKind({ intent: 'new_job', currentJob: null, recentJobs, now }).kind).toBe('new_job');
  });
  it('no recent jobs + change intent → new_job', () => {
    expect(decideKind({ intent: 'change_request', currentJob: null, recentJobs: [], now }).kind).toBe('new_job');
  });
  it('multiple recent jobs → ask_target with max 3 candidates', () => {
    const many = [1, 2, 3, 4, 5].map((i) => ({ id: `j${i}`, title: `Job ${i}`, touched_at: '2026-12-04T09:00:00.000Z' }));
    const d = decideKind({ intent: 'change_request', currentJob: null, recentJobs: many, now });
    expect(d.kind).toBe('ask_target');
    if (d.kind === 'ask_target') expect(d.candidates.length).toBeLessThanOrEqual(3);
  });
});
