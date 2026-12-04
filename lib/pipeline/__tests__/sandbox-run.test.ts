/**
 * lib/pipeline/__tests__/sandbox-run.test.ts — sandbox demo context + run
 * flow tests (B61, TECH §7.9). Samples use the MOCK provider (zero ILMU
 * calls) while the ENGINE runs live on demo workspace data. needs_state
 * fixtures build MITEC v1 (RM22,500 paid) / Kenduri v1 (RM2,350.02 paid).
 * Every sandbox action emits a judge_sandbox-tagged event payload.
 */

import { describe, it, expect } from 'vitest';
import { buildDemoContext, fixtureStateFor, sandboxEventPayload, sandboxAnswer, sandboxApproveProps } from '../sandbox-run';
import { demoAVCatalogue } from '@/lib/engine/__tests__/fixtures/demo-av';

describe('buildDemoContext (demo workspace data, engine runs live)', () => {
  it('demo-av context loads catalogue, rules, inventory, allocations', () => {
    const ctx = buildDemoContext('demo-av');
    expect(ctx.workspace_name).toBe('Demo AV Co');
    expect(ctx.is_demo).toBe(true);
    expect(Object.keys(ctx.catalogue.items).length).toBeGreaterThan(10);
    expect(ctx.rules.tax?.sst_registered).toBe(true);
    expect(ctx.inventory.length).toBeGreaterThan(5);
    expect(ctx.allocations.length).toBeGreaterThan(0);
  });

  it('demo-dapur context loads dapur catalogue', () => {
    const ctx = buildDemoContext('demo-dapur');
    expect(ctx.workspace_name).toBe('Demo Dapur');
    expect(ctx.catalogue.items['DP-NM-A']).toBeDefined();
    expect(ctx.rules.deposit?.basis).toBe('total');
  });

  it('unknown company slug rejected', () => {
    expect(() => buildDemoContext('unknown-co')).toThrow();
  });
});

describe('fixtureStateFor (needs_state)', () => {
  it('mitec_v1: approved v1 spec with RM22,500 paid', () => {
    const state = fixtureStateFor('mitec_v1');
    expect(state).not.toBeNull();
    if (!state) return;
    expect(state.company).toBe('demo-av');
    expect(state.spec.title).toContain('MITEC');
    expect(state.spec.lines.length).toBe(6);
    expect(state.payments_sen).toEqual([2250000]);
    expect(state.versions).toHaveLength(1);
    expect(state.versions[0]!.version).toBe(1);
    expect(state.versions[0]!.snapshot).not.toBeNull();
    expect(state.versions[0]!.snapshot!.totals.total_sen).toBe(4790000); // T1
  });

  it('kenduri_v1: v1 spec with RM2,350.02 paid', () => {
    const state = fixtureStateFor('kenduri_v1');
    expect(state).not.toBeNull();
    if (!state) return;
    expect(state.company).toBe('demo-dapur');
    expect(state.spec.pax).toBe(300);
    expect(state.payments_sen).toEqual([235002]);
    expect(state.versions[0]!.snapshot!.totals.total_sen).toBeGreaterThan(0);
  });

  it('null for samples without needs_state', () => {
    expect(fixtureStateFor('none')).toBeNull();
  });
});

describe('sandboxEventPayload (judge_sandbox, no transcript stored)', () => {
  it('carries sid hash, action, sample id, ms — no transcript', () => {
    const sid = 'test-session-id-123456';
    const p = sandboxEventPayload(sid, 'run', 's1', 1234);
    expect(p.action).toBe('run');
    expect(p.sample_id).toBe('s1');
    expect(p.ms).toBe(1234);
    expect(String(p.sid_hash)).not.toContain(sid);
    expect(JSON.stringify(p)).not.toContain(sid);
  });
});

// ---------------------------------------------------------------------------
// sandbox answer flow (§7.9 /answer) — s1 state + Standard answer → T1

import { sandboxAnswer as _sandboxAnswer, sandboxApproveProps as _sandboxApproveProps } from '../sandbox-run';
import { encodeSandboxState, decodeSandboxState, type SandboxState } from '../sandbox';
import { inMemoryEmitter } from '../emitter';
import { mockProvider } from '@/lib/ai/mock';
import { MITEC_V1 } from '@/lib/domain/__tests__/domain.test';

const AV_SCREEN_CODE = Object.values(demoAVCatalogue.items).find(
  (it) => it.unit_label === 'sqm' && it.tier_basis === 'quantity' && it.presets.length > 0,
)!.code;

/** s1 run state: MITEC_V1 minus the screen size, with the open question. */
function s1QuestionState(): SandboxState {
  // Purity: the question text derives the screen item NAME from the
  // catalogue — no vertical-specific literals in lib/pipeline tests.
  const screenName = demoAVCatalogue.items[AV_SCREEN_CODE]!.name;
  return {
    company: 'demo-av',
    spec: {
      ...MITEC_V1,
      lines: MITEC_V1.lines.map((l) => (l.item_ref === AV_SCREEN_CODE ? { ...l, size: null } : l)),
    },
    versions: [],
    open_question: {
      id: 'sbx-q-1',
      code: 'MISSING_SIZE',
      question: `"${screenName}" — which size did they mean?`,
      // ops DERIVED from the catalogue presets (purity: no literal codes)
      options: (demoAVCatalogue.items[AV_SCREEN_CODE]!.presets ?? []).map((p, i) => ({
        id: `o${i + 1}`,
        label: p.label,
        ops: [
          {
            op: 'update_line',
            target: { line_id: 'l4' },
            set: { preset_id: p.id, ...(p.size ? { size: p.size } : {}) },
            evidence: 'size',
            confidence: 1,
          },
        ],
      })),
    },
    payments_sen: [],
  };
}

const avCtx = () => buildDemoContext('demo-av');

describe('sandboxAnswer — s1 + Standard answer → T1 golden (B61 acceptance)', () => {
  it('applies the option, re-prices to T1, creates version v1, clears the question', async () => {
    const { emit, events } = inMemoryEmitter();
    const res = await sandboxAnswer(s1QuestionState(), 'sbx-q-1', { option_id: 'o1' }, avCtx(), mockProvider, emit);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // T1 GOLDEN (immutable)
    expect(res.result.totals.subtotal_sen).toBe(4_500_000);
    expect(res.result.totals.tax_sen).toBe(290_000);
    expect(res.result.totals.total_sen).toBe(4_790_000);
    expect(res.result.totals.deposit_required_sen).toBe(2_250_000);
    // question answered → version-ready state
    expect(res.state.open_question).toBeNull();
    expect(res.state.versions).toHaveLength(1);
    expect(res.state.versions[0]!.version).toBe(1);
    expect(res.state.versions[0]!.snapshot!.totals.total_sen).toBe(4_790_000);
    expect(res.question).toBeNull();
    // no diff (no prior snapshot)
    expect(res.diff).toBeNull();
    // the answer flow re-emitted price.totals
    expect(events.some((e) => e.type === 'price.totals')).toBe(true);
  });

  it('round-trips the answered state through a state token', () => {
    const state = s1QuestionState();
    const token = encodeSandboxState(
      { ...state, versions: [{ version: 1, snapshot: null }], open_question: null },
      'test-secret',
    );
    const back = decodeSandboxState(token, 'test-secret');
    expect(back.ok).toBe(true);
  });

  it('rejects a question_id that does not match the open question', async () => {
    const res = await sandboxAnswer(s1QuestionState(), 'sbx-q-OTHER', { option_id: 'o1' }, avCtx(), mockProvider, inMemoryEmitter().emit);
    expect(res.ok).toBe(false);
  });

  it('rejects an unknown option_id', async () => {
    const res = await sandboxAnswer(s1QuestionState(), 'sbx-q-1', { option_id: 'o99' }, avCtx(), mockProvider, inMemoryEmitter().emit);
    expect(res.ok).toBe(false);
  });

  it('free-text answer parses via the change prompt without throwing', async () => {
    const res = await sandboxAnswer(s1QuestionState(), 'sbx-q-1', { free_text: 'the standard 6m by 3.5m one' }, avCtx(), mockProvider, inMemoryEmitter().emit);
    // the mock has no fixture for this contextual text — either outcome is
    // valid per spec (fallback), but it must not throw.
    expect(typeof res.ok).toBe('boolean');
  });
});

describe('sandboxAnswer — change continuation (s4-style state)', () => {
  it('answers against a mitec_v1 state carry the payments into the re-price', async () => {
    const base = fixtureStateFor('mitec_v1');
    expect(base).not.toBeNull();
    if (!base) return;
    const state: SandboxState = { ...base, open_question: s1QuestionState().open_question };
    const res = await sandboxAnswer(state, 'sbx-q-1', { option_id: 'o1' }, avCtx(), mockProvider, inMemoryEmitter().emit);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.payments_sen).toEqual([2_250_000]);
    expect(res.result.totals.amount_paid_sen).toBe(2_250_000);
    expect(res.result.totals.balance_due_sen).toBe(2_540_000); // T1 total − paid
  });
});

describe('sandboxApproveProps', () => {
  it('returns the latest snapshot, version and a stable job id', () => {
    const state = fixtureStateFor('mitec_v1');
    expect(state).not.toBeNull();
    if (!state) return;
    const props = sandboxApproveProps(state);
    expect(props).not.toBeNull();
    expect(props!.version).toBe(1);
    expect(props!.result.totals.total_sen).toBe(4_790_000); // T1
    expect(props!.spec.lines).toHaveLength(6);
    expect(props!.jobShortId).toMatch(/^[0-9a-f]{8}$/);
  });

  it('null when no priced version exists', () => {
    const state = s1QuestionState();
    expect(sandboxApproveProps(state)).toBeNull();
  });
});
