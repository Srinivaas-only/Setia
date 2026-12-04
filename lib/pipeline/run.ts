/**
 * lib/pipeline/run.ts — runPipeline core (TECH §9.3, B37).
 *
 * The core is dependency-injected (ASR/LLM providers, workspace context,
 * persistence hooks) so tests drive it with the mock provider and an
 * in-memory emitter — no DB. The DB adapter (pipeline/db-run.ts, wired
 * when routes land in B39) implements the hooks with the admin client.
 *
 * Stage order per §9.2: run.started → audio.received? → asr.done? →
 * extract.chip* → resolve.line* → price.line* → price.unpriced* →
 * price.totals → capacity.result → (question | draft.ready) → run.done.
 * Audio deletion ALWAYS runs (finally). Money is only computed by the engine.
 */

import type { AIProvider } from '@/lib/ai/provider';
import { mockProvider } from '@/lib/ai/mock';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { Emit, PipelineEvent } from './emitter';
import {
  asrStage,
  extractStage,
  priceAndCapacity,
  ambiguityStage,
  type RunInput,
  type WorkspaceContext,
} from './stages';

export type RunHooks = {
  /** Persist the transcript + spans after ASR. */
  saveTranscript?: (transcript: string, spans: { start: number; end: number; lang: 'ms' | 'en' }[]) => Promise<void> | void;
  /** Create a quote version (returns id + version). */
  createQuoteVersion?: (spec: JobSpec, event: PipelineEvent) => Promise<{ id: string; version: number }> | { id: string; version: number };
  /** Payments recorded against the job (change flows need balance due). */
  paymentsFor: () => number[] | Promise<number[]>;
  /** New question id (DB uses gen_random_uuid). */
  nextQuestionId: () => string;
  /** Mark the run done/failed. */
  setRunStatus?: (status: 'done' | 'failed', payload?: Record<string, unknown>) => Promise<void> | void;
  /** Opportunistic purge (TECH §9.3 after()). */
  purge?: () => Promise<void> | void;
};

export type RunOptions = {
  runId: string;
  runKind: 'new_job' | 'change' | 'auto';
  company?: string;
  input: RunInput;
  ctx: WorkspaceContext;
  asrProvider?: AIProvider;
  llmProvider?: AIProvider;
  hooks: RunHooks;
};

/** The pipeline core. Emits events; returns them for tests. */
export async function runPipelineCore(opts: RunOptions, emit: Emit): Promise<PipelineEvent[]> {
  const { runId, runKind, company, input, ctx } = opts;
  const asr = opts.asrProvider ?? mockProvider;
  const llm = opts.llmProvider ?? mockProvider;
  const timings: Record<string, number> = {};
  const stage = async <T>(name: string, fn: () => Promise<T> | T): Promise<T> => {
    const t0 = Date.now();
    try {
      return await fn();
    } finally {
      timings[name] = Date.now() - t0;
    }
  };

  let status: 'done' | 'failed' = 'done';
  try {
    emit({ type: 'run.started', at: new Date().toISOString(), run_id: runId, kind: runKind, ...(company ? { company } : {}) });

    // ASR + redact (text input: asr.done with ms 0)
    const asrOut = await stage('asr', () =>
      asrStage(input, asr, emit, async () => {
        /* DB adapter deletes the storage object here; no-op in tests */
      }),
    );
    if (opts.hooks.saveTranscript) {
      await opts.hooks.saveTranscript(asrOut.transcript, asrOut.spans);
    }

    // Extraction (new_job flow; change flow lands in B38)
    const { result, prematches } = await stage('extract', () =>
      extractStage(asrOut.transcript, ctx, input, llm, emit),
    );
    if (!result.ok) {
      status = 'failed';
      emit({
        type: 'run.error',
        at: new Date().toISOString(),
        code: 'EXTRACTION_FAILED',
        message: "Couldn't understand this note — type a short summary?",
        message_ms: 'Tak dapat faham nota ini — boleh taip ringkas?',
        retryable: true,
      });
      return [];
    }
    const spec = result.spec;

    // Price + capacity (engine only)
    const payments = await opts.hooks.paymentsFor();
    const priced = await stage('price', () => priceAndCapacity(spec, ctx, payments, emit));

    // Ambiguities → question or draft
    const amb = await stage('question', () =>
      ambiguityStage(spec, ctx, prematches, llm, emit, opts.hooks.nextQuestionId()),
    );
    if (amb.blocking) {
      await opts.hooks.setRunStatus?.('done', { spec, provisional: priced });
    } else {
      const draftReady: PipelineEvent = {
        type: 'draft.ready',
        at: new Date().toISOString(),
        version: 1,
        can_approve: priced.can_approve,
      };
      if (opts.hooks.createQuoteVersion) {
        const v = await opts.hooks.createQuoteVersion(spec, draftReady);
        draftReady.quote_version_id = v.id;
        draftReady.version = v.version;
      }
      emit(draftReady);
    }

    emit({ type: 'run.done', at: new Date().toISOString(), timings_ms: timings });
    await opts.hooks.purge?.();
    await opts.hooks.setRunStatus?.(status, { spec, result: priced, timings });
    return [];
  } catch (err) {
    status = 'failed';
    emit({
      type: 'run.error',
      at: new Date().toISOString(),
      code: 'PIPELINE_ERROR',
      message: (err as Error).message?.slice(0, 200) ?? 'Pipeline failed',
      message_ms: 'Ralat proses. Cuba lagi.',
      retryable: true,
    });
    emit({ type: 'run.done', at: new Date().toISOString(), timings_ms: timings });
    await opts.hooks.purge?.(); // failure path still purges (TECH §9.3 after())
    await opts.hooks.setRunStatus?.('failed', { error: (err as Error).message });
    return [];
  }
}
