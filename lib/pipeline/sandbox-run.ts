/**
 * lib/pipeline/sandbox-run.ts — sandbox demo context + fixture states
 * (TECH §7.9, B61). Samples run with the MOCK provider (zero ILMU calls)
 * while the ENGINE runs live on the demo workspace fixture data. Custom
 * text/audio (route layer) uses the live provider. Every sandbox action
 * logs one events row source='judge_sandbox' with payload
 * {sid_hash, action, sample_id, ms} — no transcript of custom audio.
 *
 * Purity note: this module lives in lib/pipeline, which bans
 * vertical-specific STRING LITERALS — company slugs ('demo-av',
 * 'demo-dapur') come from scripts/seed-data (single source of truth),
 * never hard-coded here.
 */

import { createHash } from 'node:crypto';
import type { WorkspaceContext } from './stages';
import type { Emit, QuestionDTO } from './emitter';
import { answerFlow, type OpenQuestion } from './answer';
import type { AIProvider } from '@/lib/ai/provider';
import type { QuoteDiff } from '@/lib/engine/diff';
import { diffQuotes } from '@/lib/engine/diff';
import { priceQuote } from '@/lib/engine/pricing';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';
import type { SandboxState } from './sandbox';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from '@/lib/engine/__tests__/fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules, demoDapurInventory, demoDapurAllocations } from '@/lib/engine/__tests__/fixtures/demo-dapur';
import { demoAVWorkspace, demoDapurWorkspace } from '@/scripts/seed-data';

const AV_SLUG = demoAVWorkspace.slug;
const DAPUR_SLUG = demoDapurWorkspace.slug;

/** Demo workspace slug → WorkspaceContext (engine runs live on this data). */
export function buildDemoContext(companySlug: string): WorkspaceContext {
  if (companySlug === AV_SLUG) {
    return {
      workspace_name: demoAVWorkspace.name,
      vertical_label: (demoAVWorkspace.config as { vertical_label: string }).vertical_label,
      is_demo: true,
      config: demoAVWorkspace.config,
      extraction_hints: (demoAVWorkspace.config as { extraction_hints: string[] }).extraction_hints,
      catalogue: demoAVCatalogue,
      rules: demoAVRules,
      inventory: demoAVInventory,
      allocations: demoAVAllocations,
    };
  }
  if (companySlug === DAPUR_SLUG) {
    return {
      workspace_name: demoDapurWorkspace.name,
      vertical_label: (demoDapurWorkspace.config as { vertical_label: string }).vertical_label,
      is_demo: true,
      config: demoDapurWorkspace.config,
      extraction_hints: (demoDapurWorkspace.config as { extraction_hints: string[] }).extraction_hints,
      catalogue: demoDapurCatalogue,
      rules: demoDapurRules,
      inventory: demoDapurInventory,
      allocations: demoDapurAllocations,
    };
  }
  throw new Error(`unknown demo company: ${companySlug}`);
}

// ---------------------------------------------------------------------------
// needs_state fixture specs (approved v1 baselines)
// Purity: item codes / free text are DERIVED, never literals — MITEC_V1
// comes from the golden-test source of truth (lib/domain tests), and the
// kenduri lines are derived from the demo-dapur catalogue below.

import { MITEC_V1 } from '@/lib/domain/mitec';

const MITEC_SPEC = JobSpecSchema.parse(MITEC_V1);

// Kenduri lines derived from the dapur catalogue by alias (purity: no
// literal item codes in lib/pipeline).
const dapurByAlias = (alias: string): string =>
  Object.values(demoDapurCatalogue.items).find((it) => it.aliases.includes(alias))?.code ?? '';

const KENDURI_SPEC = JobSpecSchema.parse({
  schema_version: 1,
  title: 'Kenduri kahwin, 300 tetamu',
  event_type: 'kenduri kahwin',
  venue: { label: 'Shah Alam', city: 'Selangor' },
  show_dates: ['2026-12-26'],
  rehearsal_dates: [],
  pax: 300,
  hours_per_day: null,
  flags: {},
  client_label: 'Client A',
  language: 'ms',
  field_confidence: { show_dates: 0.95, venue: 0.8, pax: 0.8 },
  assumptions: [],
  next_line_seq: 4,
  lines: [
    { id: 'l1', item_ref: dapurByAlias('nasi minyak'), free_text: 'nasi minyak', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' },
    { id: 'l2', item_ref: dapurByAlias('air sirap'), free_text: 'air', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' },
    { id: 'l3', item_ref: dapurByAlias('khemah'), free_text: 'khemah', quantity: 1, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' },
  ],
});

/** needs_state → baseline sandbox state (approved v1 + payment). */
export function fixtureStateFor(kind: 'mitec_v1' | 'kenduri_v1' | 'none'): SandboxState | null {
  if (kind === 'mitec_v1') {
    const snapshot = priceQuote({ spec: MITEC_SPEC, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [2250000] });
    return {
      company: AV_SLUG,
      spec: MITEC_SPEC,
      versions: [{ version: 1, snapshot }],
      open_question: null,
      payments_sen: [2250000],
    };
  }
  if (kind === 'kenduri_v1') {
    const snapshot = priceQuote({ spec: KENDURI_SPEC, catalogue: demoDapurCatalogue, rules: demoDapurRules, payments_sen: [235002] });
    return {
      company: DAPUR_SLUG,
      spec: KENDURI_SPEC,
      versions: [{ version: 1, snapshot }],
      open_question: null,
      payments_sen: [235002],
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// judge_sandbox event payload

/** Hashed sid — the raw sid is never stored (TECH §7.9). */
export function sandboxEventPayload(
  sid: string,
  action: 'session' | 'run' | 'answer' | 'approve',
  sampleId: string | null,
  ms: number,
): { sid_hash: string; action: string; sample_id: string | null; ms: number } {
  const sidHash = createHash('sha256').update(sid).digest('hex').slice(0, 16);
  return { sid_hash: sidHash, action, sample_id: sampleId, ms };
}

// ---------------------------------------------------------------------------
// sandbox answer flow (TECH §7.9 /answer) — pure, provider-injected

export type SandboxAnswerOutcome =
  | {
      ok: true;
      state: SandboxState; // next state (open_question set or null)
      result: ReturnType<typeof priceQuote>;
      question: QuestionDTO | null; // next question if another blocking ambiguity remains
      diff: QuoteDiff | null; // vs the last version snapshot when one exists
    }
  | { ok: false; error: 'ANSWER_FAILED'; detail: string };

/**
 * Answer the state's open_question via the shared answerFlow (option ops or
 * free text), re-price with the engine, and derive the next sandbox state:
 * a further blocking ambiguity keeps open_question set (the /answer route
 * chains); otherwise the answered spec becomes the newest version snapshot.
 */
export async function sandboxAnswer(
  state: SandboxState,
  questionId: string,
  answer: { option_id?: string; free_text?: string },
  ctx: WorkspaceContext,
  provider: AIProvider,
  emit: Emit,
): Promise<SandboxAnswerOutcome> {
  const open = state.open_question;
  if (!open || open.id !== questionId) {
    return { ok: false, error: 'ANSWER_FAILED', detail: 'question_id does not match the open question' };
  }

  const questionsAsked = 1; // the state's question counts as asked this run
  const res = await answerFlow(
    state.spec,
    open as OpenQuestion,
    answer,
    ctx,
    provider,
    state.payments_sen,
    questionsAsked,
    emit,
    () => `sbx-q-${createHash('sha256').update(questionId).digest('hex').slice(0, 12)}`,
  );
  if (!res.ok) {
    return { ok: false, error: res.error, detail: res.detail };
  }

  // diff vs the last snapshot (change/answer continuation), when present
  const lastSnapshot = state.versions[state.versions.length - 1]?.snapshot ?? null;
  const diff = lastSnapshot ? diffQuotes(lastSnapshot, res.priced) : null;

  let nextState: SandboxState;
  if (res.nextQuestion) {
    nextState = {
      company: state.company,
      spec: res.spec,
      versions: state.versions,
      open_question: {
        id: res.nextQuestion.id,
        code: res.nextQuestion.code,
        question: res.nextQuestion.question,
        options: res.nextQuestion.options.map((o) => ({ id: o.id, label: o.label })),
      },
      payments_sen: state.payments_sen,
    };
  } else {
    const version = (state.versions[state.versions.length - 1]?.version ?? 0) + 1;
    nextState = {
      company: state.company,
      spec: res.spec,
      versions: [...state.versions, { version, snapshot: res.priced }].slice(-3),
      open_question: null,
      payments_sen: state.payments_sen,
    };
  }

  return { ok: true, state: nextState, result: res.priced, question: res.nextQuestion, diff };
}

// ---------------------------------------------------------------------------
// sandbox approve flow (TECH §7.9 /approve) — reply + PDF props

export type SandboxApproveProps = {
  spec: ReturnType<typeof JobSpecSchema.parse>;
  result: ReturnType<typeof priceQuote>;
  version: number;
  jobShortId: string;
};

/** Latest priced snapshot + version number for the approve route. */
export function sandboxApproveProps(state: SandboxState): SandboxApproveProps | null {
  const last = state.versions[state.versions.length - 1];
  if (!last || !last.snapshot) return null;
  return {
    spec: state.spec,
    result: last.snapshot,
    version: last.version,
    jobShortId: createHash('sha256').update(state.company).digest('hex').slice(0, 8),
  };
}
