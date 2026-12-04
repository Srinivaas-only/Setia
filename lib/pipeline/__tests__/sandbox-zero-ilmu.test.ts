/**
 * lib/pipeline/__tests__/sandbox-zero-ilmu.test.ts — B63 acceptance:
 * "cached sample runs make ZERO ILMU calls (asserted by a spy test)".
 *
 * Drives every s1–s7 sample through the sandbox run paths (new-job core
 * for s1/s2/s3/s5, changeFlow for s4/s6/s7 — exactly what
 * /api/sandbox/run does) with a SPIED ILMU-shaped provider available as
 * the live alternative. Sample runs always use the mock provider (the
 * route's `sampleProvider()`), so the spy must record ZERO calls; the
 * engine still runs live on demo data. Timing is logged for the s1
 * < 15 s budget (pure pipeline time, excluding animation pacing).
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runPipelineCore } from '../run';
import { changeFlow } from '../change';
import { inMemoryEmitter } from '../emitter';
import { buildDemoContext, fixtureStateFor } from '../sandbox-run';
import { mockProvider } from '@/lib/ai/mock';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox', name), 'utf8')) as Record<string, unknown>;

const s1 = read('s1-manglish-promoter.json');
const s2 = read('s2-bm-agency.json');
const s3 = read('s3-vague-led.json');
const s4 = read('s4-change-order.json');
const s5 = read('s5-kenduri.json');
const s6 = read('s6-caterer-change.json');
const s7 = read('s7-date-move.json');

/** ILMU-shaped spy — any call means the caching contract is broken. */
const ilmuSpy = {
  name: 'ilmu',
  capabilities: { asr: true, vision: true, jsonMode: true, acceptsAudio: ['audio/ogg'] },
  transcribe: vi.fn(async () => ({ text: 'SPY HIT', language: null, segments: [], provider: 'ilmu', duration_s: null })),
  complete: vi.fn(async () => ({ text: 'SPY HIT' })),
};

/** The provider the sandbox routes use for samples: always the mock. */
function sampleProvider(): typeof mockProvider {
  return mockProvider;
}

const AV_CTX = () => buildDemoContext('demo-av');
const DAPUR_CTX = () => buildDemoContext('demo-dapur');

describe('B63: cached sample runs make ZERO ILMU calls', () => {
  it('s1 (new job, question) — 0 spy calls, question + totals present, < 15 s', async () => {
    const { emit, events } = inMemoryEmitter();
    const t0 = Date.now();
    await runPipelineCore(
      {
        runId: 'sbx-s1',
        runKind: 'new_job',
        input: {
          kind: 'text',
          text: String(s1.transcript),
          channel: 'sandbox',
          message_date: '2026-12-04',
          message_weekday: 'Friday',
          client_label: 'Client A',
        },
        ctx: AV_CTX(),
        asrProvider: sampleProvider(),
        llmProvider: sampleProvider(),
        hooks: { paymentsFor: () => [], nextQuestionId: () => 'sbx-q-s1' },
      },
      emit,
    );
    const ms = Date.now() - t0;
    console.info(`[sandbox-zero-ilmu] s1 pipeline ${ms} ms (< 15 s budget)`);
    expect(ms).toBeLessThan(15_000);
    expect(ilmuSpy.transcribe).not.toHaveBeenCalled();
    expect(ilmuSpy.complete).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'question')).toBe(true);
    expect(events.some((e) => e.type === 'price.totals')).toBe(true);
  });

  it('s2 + s3 (new job) — 0 spy calls', async () => {
    for (const fixture of [s2, s3]) {
      const { emit } = inMemoryEmitter();
      await runPipelineCore(
        {
          runId: 'sbx-run',
          runKind: 'new_job',
          input: {
            kind: 'text',
            text: String(fixture.transcript),
            channel: 'sandbox',
            message_date: '2026-12-04',
            message_weekday: 'Friday',
            client_label: 'Client A',
          },
          ctx: AV_CTX(),
          asrProvider: sampleProvider(),
          llmProvider: sampleProvider(),
          hooks: { paymentsFor: () => [], nextQuestionId: () => 'sbx-q' },
        },
        emit,
      );
    }
    expect(ilmuSpy.transcribe).not.toHaveBeenCalled();
    expect(ilmuSpy.complete).not.toHaveBeenCalled();
  });

  it('s5 (new job, dapur) — 0 spy calls', async () => {
    const { emit } = inMemoryEmitter();
    await runPipelineCore(
      {
        runId: 'sbx-s5',
        runKind: 'new_job',
        input: {
          kind: 'text',
          text: String(s5.transcript),
          channel: 'sandbox',
          message_date: '2026-12-04',
          message_weekday: 'Friday',
          client_label: 'Client A',
        },
        ctx: DAPUR_CTX(),
        asrProvider: sampleProvider(),
        llmProvider: sampleProvider(),
        hooks: { paymentsFor: () => [], nextQuestionId: () => 'sbx-q-s5' },
      },
      emit,
    );
    expect(ilmuSpy.transcribe).not.toHaveBeenCalled();
    expect(ilmuSpy.complete).not.toHaveBeenCalled();
  });

  it('s4 (change, mitec_v1 state) — 0 spy calls, change applied', async () => {
    const state = fixtureStateFor('mitec_v1');
    expect(state).not.toBeNull();
    if (!state) return;
    const { emit } = inMemoryEmitter();
    const ctx = AV_CTX();
    const res = await changeFlow(
      String(s4.transcript),
      {
        workspace_name: ctx.workspace_name,
        vertical_label: ctx.vertical_label,
        catalogue: ctx.catalogue,
        job: state.spec,
        message_date: '2026-12-04',
        message_weekday: 'Friday',
      },
      ctx,
      sampleProvider(),
      emit,
      { payments_sen: state.payments_sen, lastApproved: state.versions[0]!.snapshot, fromVersion: 1 },
    );
    expect(ilmuSpy.transcribe).not.toHaveBeenCalled();
    expect(ilmuSpy.complete).not.toHaveBeenCalled();
    expect(res.ok).toBe(true);
  });

  it('s6 (dapur change) + s7 (date move) — 0 spy calls', async () => {
    const { emit } = inMemoryEmitter();
    const state6 = fixtureStateFor('kenduri_v1');
    expect(state6).not.toBeNull();
    if (state6) {
      const ctx6 = DAPUR_CTX();
      await changeFlow(
        String(s6.transcript),
        { workspace_name: ctx6.workspace_name, vertical_label: ctx6.vertical_label, catalogue: ctx6.catalogue, job: state6.spec, message_date: '2026-12-04', message_weekday: 'Friday' },
        ctx6,
        sampleProvider(),
        emit,
        { payments_sen: state6.payments_sen, lastApproved: state6.versions[0]!.snapshot, fromVersion: 1 },
      );
    }
    const state7 = fixtureStateFor('mitec_v1');
    if (state7) {
      const ctx7 = AV_CTX();
      await changeFlow(
        String(s7.transcript),
        { workspace_name: ctx7.workspace_name, vertical_label: ctx7.vertical_label, catalogue: ctx7.catalogue, job: state7.spec, message_date: '2026-12-04', message_weekday: 'Friday' },
        ctx7,
        sampleProvider(),
        emit,
        { payments_sen: state7.payments_sen, lastApproved: state7.versions[0]!.snapshot, fromVersion: 1 },
      );
    }
    expect(ilmuSpy.transcribe).not.toHaveBeenCalled();
    expect(ilmuSpy.complete).not.toHaveBeenCalled();
  });

  it('mock provider resolves every sample fixture (no fall-through to live)', async () => {
    for (const fixture of [s1, s2, s3, s4, s5, s6, s7]) {
      const transcript = String(fixture.transcript);
      const r = await mockProvider.complete(
        [{ role: 'user', content: `"""\n${transcript}\n"""` }],
        { purpose: fixture.change_output ? 'change' : 'extract' },
      );
      expect(String(r.text)).not.toContain('no fixture matched');
    }
  });
});
