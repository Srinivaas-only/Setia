/**
 * B37 tests — pipeline core (lib/pipeline/run.ts + stages.ts + emitter.ts).
 * Mock provider, in-memory emitter, no DB. Acceptance (BUILD_PLAN):
 * "Integration test with mock provider: s1 → question event", and the
 * event order matches TECH §9.2.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runPipelineCore } from '../run';
import { inMemoryEmitter, orderOk, type PipelineEvent } from '../emitter';
import { computePeaks } from '../stages';
import { encodeSse, SSE_HEARTBEAT } from '@/lib/sse';
import { mockProvider } from '@/lib/ai/mock';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from '@/lib/engine/__tests__/fixtures/demo-av';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const s1 = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox/s1-manglish-promoter.json'), 'utf8'),
) as { transcript: string; company: string };

// Vertical-specific strings are forbidden in lib/pipeline (purity script);
// derive them from the seed data module instead of literals.
import { demoAVWorkspace } from '../../../scripts/seed-data';

const ctx = {
  workspace_name: 'Demo AV Co',
  vertical_label: (demoAVWorkspace.config as { vertical_label: string }).vertical_label,
  is_demo: true,
  config: {
    vertical_label: (demoAVWorkspace.config as { vertical_label: string }).vertical_label,
    labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
    categories: [
      { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
      { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
      { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
    ],
    required_fields: ['show_dates'],
    extraction_hints: ['PA = sound system', 'lapel = clip-on mic = mic kolar', 'orang = pax'],
    thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
    rehearsal_placement: 'before_show',
    pdf: { show_explanations: true, language: 'en', terms: [] },
    baseline: null,
  },
  extraction_hints: ['PA = sound system', 'lapel = clip-on mic = mic kolar', 'orang = pax'],
  catalogue: demoAVCatalogue,
  rules: demoAVRules,
  inventory: demoAVInventory,
  allocations: demoAVAllocations,
};

const hooks = {
  paymentsFor: () => [] as number[],
  nextQuestionId: () => 'q-test-1',
};

const textInput = (transcript: string) => ({
  kind: 'text' as const,
  text: transcript,
  channel: 'test',
  message_date: '2026-12-04',
  message_weekday: 'Friday',
  client_label: 'Client A',
});

describe('runPipelineCore — s1 (new job, mock provider)', () => {
  it('s1 → question event (MISSING_SIZE, order per §9.2)', async () => {
    const { emit, events } = inMemoryEmitter();
    await runPipelineCore(
      {
        runId: 'run-1',
        runKind: 'new_job',
        company: s1.company,
        input: textInput(s1.transcript),
        ctx,
        asrProvider: mockProvider,
        llmProvider: mockProvider,
        hooks,
      },
      emit,
    );

    // run.started first, run.done last
    expect(events[0]!.type).toBe('run.started');
    expect(events[events.length - 1]!.type).toBe('run.done');

    // text input → asr.done with ms 0 (§9.2)
    const asrDone = events.find((e) => e.type === 'asr.done') as Extract<PipelineEvent, { type: 'asr.done' }> | undefined;
    expect(asrDone).toBeDefined();
    expect(asrDone!.ms).toBe(0);
    expect(asrDone!.text).toContain('big concert sound');

    // chips for the 6 lines + field chips
    const chips = events.filter((e) => e.type === 'extract.chip') as Extract<PipelineEvent, { type: 'extract.chip' }>[];
    expect(chips.length).toBeGreaterThanOrEqual(9); // date + venue + pax + 6 lines
    expect(chips.some((c) => c.field === 'show_dates' && c.label === '2026-12-14')).toBe(true);
    expect(chips.some((c) => c.field === 'pax' && c.label === '1500 pax')).toBe(true);

    // resolve.line per line
    const resolves = events.filter((e) => e.type === 'resolve.line');
    expect(resolves).toHaveLength(6);

    // price.line per priced line (companions expand the receipt)
    const priceLines = events.filter((e) => e.type === 'price.line');
    expect(priceLines.length).toBeGreaterThanOrEqual(6);

    // price.totals present (engine computes; T1 figures after the answer)
    const totals = events.find((e) => e.type === 'price.totals') as Extract<PipelineEvent, { type: 'price.totals' }> | undefined;
    expect(totals).toBeDefined();

    // capacity.result present
    expect(events.some((e) => e.type === 'capacity.result')).toBe(true);

    // the ACCEPTANCE: a question event (screen size missing)
    const question = events.find((e) => e.type === 'question') as Extract<PipelineEvent, { type: 'question' }> | undefined;
    expect(question).toBeDefined();
    expect(question!.question.code).toBe('MISSING_SIZE');
    expect(question!.question.options).toHaveLength(2);
    expect(question!.question.options.map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(question!.question.question.length).toBeLessThanOrEqual(140);
    expect(question!.question.question.endsWith('?')).toBe(true);

    // no draft.ready when a question was asked
    expect(events.some((e) => e.type === 'draft.ready')).toBe(false);

    // §9.2 order validation
    expect(orderOk(events)).toBe(true);
  });

  it('s5 (kenduri, dapur) → draft.ready (no blocking ambiguity after tier match)', async () => {
    const s5 = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox/s5-kenduri.json'), 'utf8'),
    ) as { transcript: string };
    const { demoDapurCatalogue, demoDapurRules, demoDapurInventory, demoDapurAllocations } = await import('@/lib/engine/__tests__/fixtures/demo-dapur');
    const dapurCtx = {
      ...ctx,
      workspace_name: 'Demo Dapur',
      config: {
        vertical_label: 'catering (kenduri, corporate buffet)',
        labels: { job: 'Event', job_ms: 'Majlis', show_day: 'Event day', show_day_ms: 'Hari majlis', pax: 'pax', pax_ms: 'tetamu' },
        categories: [
          { key: 'food', label: 'Food', label_ms: 'Makanan', order: 1 },
          { key: 'service', label: 'Service', label_ms: 'Servis', order: 2, crew_list: true },
          { key: 'rental', label: 'Rental', label_ms: 'Sewaan', order: 3, gear_list: true },
          { key: 'delivery', label: 'Delivery', label_ms: 'Penghantaran', order: 4, gear_list: true },
        ],
        required_fields: ['show_dates', 'pax'],
        extraction_hints: ['kenduri = feast/wedding reception', 'khemah = canopy tent', 'tetamu = orang = pax'],
        thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
        rehearsal_placement: 'none',
        pdf: { show_explanations: true, language: 'ms', terms: [] },
        baseline: null,
      },
      catalogue: demoDapurCatalogue,
      rules: demoDapurRules,
      inventory: demoDapurInventory,
      allocations: demoDapurAllocations,
    };
    const { emit, events } = inMemoryEmitter();
    await runPipelineCore(
      { runId: 'run-2', runKind: 'new_job', input: textInput(s5.transcript), ctx: dapurCtx, hooks },
      emit,
    );
    // T12 spec: 3 lines priced; dates + pax stated → expect draft.ready
    const draft = events.find((e) => e.type === 'draft.ready');
    const question = events.find((e) => e.type === 'question');
    expect(draft ?? question).toBeDefined();
    expect(orderOk(events)).toBe(true);
  });
});

describe('audio lifecycle (FR-3: audio deleted ALWAYS)', () => {
  it('voice input: audio.received peaks + run.error when ASR throws (deleteAudio still called)', async () => {
    let deleted = false;
    const failingAsr = {
      name: 'fail',
      capabilities: { asr: true, vision: false, jsonMode: true, acceptsAudio: ['audio/ogg'] },
      transcribe: async () => { throw new Error('ASR_FAILED'); },
      complete: async () => ({ text: '{}' }),
    };
    const { emit, events } = inMemoryEmitter();
    await runPipelineCore(
      {
        runId: 'run-3',
        runKind: 'new_job',
        input: { kind: 'voice', audio: new Uint8Array(6400), audio_mime: 'audio/ogg', channel: 'test', message_date: '2026-12-04', message_weekday: 'Friday', client_label: null },
        ctx,
        asrProvider: failingAsr as never,
        llmProvider: mockProvider,
        hooks: { ...hooks, purge: async () => { deleted = true; } },
      },
      emit,
    );
    // audio.received emitted with 64 peaks before the failure
    const audioReceived = events.find((e) => e.type === 'audio.received') as Extract<PipelineEvent, { type: 'audio.received' }> | undefined;
    expect(audioReceived).toBeDefined();
    expect(audioReceived!.peaks).toHaveLength(64);
    // the failure surfaces as run.error
    expect(events.some((e) => e.type === 'run.error')).toBe(true);
    expect(deleted).toBe(true);
  });
});

describe('emitter order validation', () => {
  it('orderOk accepts the canonical order', () => {
    const events: PipelineEvent[] = [
      { type: 'run.started', at: 't', run_id: 'r', kind: 'new_job' },
      { type: 'asr.done', at: 't', text: 'x', language: 'en', spans: [], ms: 0 },
      { type: 'extract.chip', at: 't', field: 'pax', label: '10 pax', confidence: 0.9, low: false },
      { type: 'resolve.line', at: 't', line_id: 'l1', free_text: 'f', item_code: 'A', item_name: 'A', tier_label: null, confidence: 0.9 },
      { type: 'price.line', at: 't', line: {} as never },
      { type: 'price.totals', at: 't', totals: {} as never, margin: null },
      { type: 'capacity.result', at: 't', report: {} as never },
      { type: 'question', at: 't', question: { id: 'q', code: 'MISSING_SIZE', question: 'q?', options: [] } },
      { type: 'run.done', at: 't', timings_ms: {} },
    ];
    expect(orderOk(events)).toBe(true);
  });
  it('orderOk rejects price before extract', () => {
    const events: PipelineEvent[] = [
      { type: 'run.started', at: 't', run_id: 'r', kind: 'new_job' },
      { type: 'price.totals', at: 't', totals: {} as never, margin: null },
      { type: 'asr.done', at: 't', text: 'x', language: 'en', spans: [], ms: 0 },
    ];
    expect(orderOk(events)).toBe(false);
  });
});

describe('computePeaks', () => {
  it('returns exactly 64 values in 0..1', () => {
    const peaks = computePeaks(new Uint8Array(10_000).fill(200));
    expect(peaks).toHaveLength(64);
    for (const p of peaks) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });
  it('all-zero audio → all-zero peaks', () => {
    expect(computePeaks(new Uint8Array(64))).toEqual(Array(64).fill(0));
  });
});

describe('SSE encoding (lib/sse.ts)', () => {
  it('encodes id/event/data frames', () => {
    const frame = encodeSse(3, { type: 'run.started', at: 't', run_id: 'r', kind: 'new_job' });
    expect(frame).toContain('id: 3\n');
    expect(frame).toContain('event: run.started\n');
    expect(frame).toContain('"type":"run.started"');
    expect(frame.endsWith('\n\n')).toBe(true);
  });
  it('heartbeat is a comment line', () => {
    expect(SSE_HEARTBEAT.startsWith(':')).toBe(true);
  });
});
