/**
 * POST /api/sandbox/run — TECH §7.9, B61. Public, stateless, SSE response.
 * Body (JSON): { session_token, company, sample_id? | text?, state? }.
 * Samples: mock provider (ZERO ILMU calls), engine runs LIVE on demo data.
 * Custom text: live ILMU. Audio kept in memory only (never Storage).
 * Rate limits: IP 5/h + 20/day live runs; global 500/day + 15/min;
 * cached samples unlimited but 60 req/min/IP. On limit → 429 RATE_LIMITED.
 * Every action logs one events row source='judge_sandbox'.
 * Final event `state` carries the HMAC state_token.
 */

import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { errorResponse } from '@/lib/api/envelope';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';
import { verifySessionToken, decodeSandboxState, encodeSandboxState, type SandboxState } from '@/lib/pipeline/sandbox';
import { buildDemoContext, fixtureStateFor, sandboxEventPayload } from '@/lib/pipeline/sandbox-run';
import { runPipelineCore } from '@/lib/pipeline/run';
import { changeFlow } from '@/lib/pipeline/change';
import { priceQuote } from '@/lib/engine/pricing';
import { findAmbiguities } from '@/lib/engine/ambiguities';
import { checkCapacity } from '@/lib/engine/capacity';
import { askQuestion } from '@/lib/ai/question';
import { getLLM } from '@/lib/ai/provider';
import { mockProvider } from '@/lib/ai/mock';
import { redact } from '@/lib/privacy/redact';
import { sseResponse } from '@/lib/sse';
import { callerIp, sandboxCacheAllowed, sandboxGlobalAllowed, sandboxIpAllowed } from '@/lib/ratelimit';
import type { PipelineEvent, Emit } from '@/lib/pipeline/emitter';
import type { JobSpec } from '@/lib/domain/jobspec';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';
import { VerticalConfig } from '@/lib/domain/vertical-config';
import { prematch } from '@/lib/ai/catalogue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({
  session_token: z.string().min(10),
  company: z.enum(['demo-av', 'demo-dapur']),
  sample_id: z.string().max(8).optional(),
  text: z.string().min(1).max(1_000).optional(),
  state: z.string().optional(),
});

function loadFixture(sampleId: string): Record<string, unknown> | null {
  const map: Record<string, string> = {
    s1: 's1-manglish-promoter',
    s2: 's2-bm-agency',
    s3: 's3-vague-led',
    s4: 's4-change-order',
    s5: 's5-kenduri',
    s6: 's6-caterer-change',
    s7: 's7-date-move',
  };
  const file = map[sampleId];
  if (!file) return null;
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), 'fixtures', 'sandbox', `${file}.json`), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  const t0 = Date.now();
  let sid = '';
  let sampleId: string | null = null;

  try {
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }
    const body = parsed.data;

    // session token
    const session = verifySessionToken(body.session_token, Date.now(), serverEnv().SANDBOX_SECRET);
    if (!session.ok) {
      return errorResponse(401, 'BAD_SESSION', 'Session expired — reload the page.', 'Sesi tamat — muat semula halaman.');
    }
    sid = session.sid;
    sampleId = body.sample_id ?? null;

    // sample: cached path (60/min/IP); custom text: live path (IP + global caps)
    const ip = callerIp(request);
    const isSample = Boolean(body.sample_id);
    if (isSample) {
      const cacheOk = await sandboxCacheAllowed(ip);
      if (!cacheOk) {
        return errorResponse(429, 'RATE_LIMITED', 'Demo limit reached — try again in a minute.', 'Had demo dicapai — cuba lagi sebentar.', 60);
      }
    } else {
      const ipOk = await sandboxIpAllowed(ip);
      const globalOk = ipOk ? await sandboxGlobalAllowed() : false;
      if (!ipOk || !globalOk) {
        return errorResponse(429, 'RATE_LIMITED', 'Demo limit reached — try a sample note.', 'Had demo dicapai — cuba nota contoh.', 600);
      }
    }

    // state: client-provided (change/answer continuation) or needs_state fixture
    let state: SandboxState | null = null;
    if (body.state) {
      const decoded = decodeSandboxState(body.state, serverEnv().SANDBOX_SECRET);
      if (!decoded.ok) {
        return errorResponse(403, 'BAD_STATE', 'Session state invalid — restart the demo.', 'Keadaan sesi tidak sah — mula semula demo.');
      }
      state = decoded.state;
    } else if (isSample) {
      const fixture = loadFixture(body.sample_id!);
      const needsState = fixture?.needs_state as string | undefined;
      if (needsState === 'mitec_v1' || needsState === 'kenduri_v1') {
        state = fixtureStateFor(needsState);
      }
    }

    const transcript = isSample
      ? String(loadFixture(body.sample_id!)?.transcript ?? '')
      : redact(body.text ?? '');

    const ctx = buildDemoContext(body.company);
    const provider = isSample ? mockProvider : getLLM();

    async function* stream(): AsyncGenerator<PipelineEvent, void, unknown> {
      const buffer: PipelineEvent[] = [];
      const collecting: Emit = (e) => {
        buffer.push(e);
      };

      let nextState: SandboxState | null = null;

      if (state && state.spec && state.spec.lines && transcript) {
        // CHANGE run (state + new message) — s4/s6/s7 style
        const fromVersion = state.versions.length;
        const result = await changeFlow(
          transcript,
          {
            workspace_name: ctx.workspace_name,
            vertical_label: ctx.vertical_label,
            catalogue: ctx.catalogue,
            job: JobSpecSchema.parse(state.spec),
            message_date: new Date().toISOString().slice(0, 10),
            message_weekday: 'Friday',
          },
          ctx,
          provider,
          collecting,
          {
            payments_sen: state.payments_sen,
            lastApproved: state.versions[0]?.snapshot ?? null,
            fromVersion,
          },
        );
        if (result.ok) {
          const priced = priceQuote({ spec: result.spec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen: state.payments_sen });
          // change runs also stream a capacity report (s7's T10 clash
          // "only 4 are free" surfaces here, same as the new-job path)
          const report = checkCapacity({
            result: priced,
            catalogue: ctx.catalogue,
            inventory: ctx.inventory,
            allocations: ctx.allocations,
          });
          collecting({ type: 'capacity.result', at: new Date().toISOString(), report });
          nextState = {
            company: body.company,
            spec: result.spec,
            versions: [...state.versions, { version: fromVersion + 1, snapshot: priced }].slice(-3),
            open_question: null,
            payments_sen: state.payments_sen,
          };
        } else {
          yield { type: 'run.error', at: new Date().toISOString(), code: 'CHANGE_FAILED', message: result.detail, message_ms: 'Perubahan gagal diproses.', retryable: true };
        }
      } else if (transcript) {
        // NEW JOB run — samples: mock; custom: live ILMU; engine LIVE on demo data.
        // The core hands the REAL extracted spec + priced result back via
        // setRunStatus (the DB adapter uses the same hook); the state token
        // then carries exact data instead of a lossy chip reconstruction.
        let runSpec: JobSpec | null = null;
        let runResult: ReturnType<typeof priceQuote> | null = null;
        await runPipelineCore(
          {
            runId: `sbx-${randomUUID()}`,
            runKind: 'new_job',
            company: body.company,
            input: {
              kind: 'text',
              text: transcript,
              channel: 'sandbox',
              message_date: new Date().toISOString().slice(0, 10),
              message_weekday: 'Friday',
              client_label: 'Client A',
            },
            ctx,
            asrProvider: provider,
            llmProvider: provider,
            hooks: {
              paymentsFor: () => state?.payments_sen ?? [],
              nextQuestionId: () => `sbx-q-${randomUUID()}`,
              setRunStatus: (_status, payload) => {
                if (!payload) return;
                const p = payload as { spec?: JobSpec; result?: ReturnType<typeof priceQuote> };
                if (p.spec) runSpec = JobSpecSchema.parse(p.spec);
                if (p.result) runResult = p.result;
              },
            },
          },
          collecting,
        );

        // derive the next sandbox state from the run
        const question = buffer.find((e): e is Extract<PipelineEvent, { type: 'question' }> => e.type === 'question');
        const draft = buffer.find((e): e is Extract<PipelineEvent, { type: 'draft.ready' }> => e.type === 'draft.ready');
        const effectiveSpec = runSpec ?? deriveSpecFromEvents(buffer);
        if (question) {
          // Question DTO options carry no ops — re-derive them from the SAME
          // deterministic ambiguity finder that produced the question, so the
          // /answer flow can apply the chosen option (preset + size).
          const cfg = VerticalConfig.parse(ctx.config);
          const pre = prematch(transcript, ctx.catalogue, ctx.extraction_hints);
          const ambiguities = findAmbiguities(effectiveSpec, ctx.catalogue, cfg, pre);
          const blocking = ambiguities.find((a) => a.code === question.question.code);
          const optionOps = (o: { id: string }): unknown[] => {
            const match = blocking?.candidate_options.find((co) => co.id === o.id);
            return match?.ops ?? [];
          };
          nextState = {
            company: body.company,
            spec: effectiveSpec,
            versions: state?.versions ?? [],
            open_question: {
              id: question.question.id,
              code: question.question.code,
              question: question.question.question,
              options: question.question.options.map((o) => ({ id: o.id, label: o.label, ops: optionOps(o) })),
            },
            payments_sen: state?.payments_sen ?? [],
          };
          void draft;
        } else if (draft && (runResult ?? effectiveSpec)) {
          // full priced version without a question — runResult from the
          // core when the status hook captured it, else re-priced from the
          // real extracted spec.
          nextState = {
            company: body.company,
            spec: effectiveSpec,
            versions: [
              {
                version: 1,
                snapshot: runResult ?? priceQuote({ spec: effectiveSpec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen: state?.payments_sen ?? [] }),
              },
            ],
            open_question: null,
            payments_sen: state?.payments_sen ?? [],
          };
        }
      }

      for (const e of buffer) yield e;

      if (nextState && nextState.spec.lines.length > 0) {
        yield { type: 'state', at: new Date().toISOString(), state_token: encodeSandboxState(nextState, serverEnv().SANDBOX_SECRET) };
      }
    }

    // judge_sandbox event (payload has no transcript)
    const db = getAdminClient();
    const wsId = body.company === 'demo-dapur' ? serverEnv().DEMO_DAPUR_WORKSPACE_ID : serverEnv().DEMO_AV_WORKSPACE_ID;
    if (wsId) {
      await db.from('events').insert({
        workspace_id: wsId,
        job_id: null,
        type: 'sandbox.run',
        source: 'judge_sandbox',
        payload: sandboxEventPayload(sid, 'run', sampleId, Date.now() - t0),
      });
    }

    return sseResponse(stream());
  } catch {
    return errorResponse(500, 'INTERNAL', 'Something went wrong. Try again.', 'Ada masalah. Cuba lagi.');
  }
}

/**
 * Reconstruct a minimal JobSpec from extract.chip events (the sandbox
 * answer flow re-runs from this). Lossy (no sizes/quantities from chips)
 * — the answer flow's ops re-apply on top, and the engine re-prices.
 */
function deriveSpecFromEvents(buffer: PipelineEvent[]): JobSpec {
  const chips = buffer.filter((e): e is Extract<PipelineEvent, { type: 'extract.chip' }> => e.type === 'extract.chip');
  const dateChip = chips.find((c) => c.field === 'show_dates');
  const venueChip = chips.find((c) => c.field === 'venue');
  const paxChip = chips.find((c) => c.field === 'pax');
  const lineChips = chips.filter((c) => c.field === 'line');
  const resolves = buffer.filter((e): e is Extract<PipelineEvent, { type: 'resolve.line' }> => e.type === 'resolve.line');

  const lines = lineChips.map((c, i): JobSpec['lines'][number] => ({
    id: c.line_id ?? `l${i + 1}`,
    item_ref: resolves.find((r) => r.line_id === (c.line_id ?? ''))?.item_code ?? null,
    free_text: c.label,
    quantity: null,
    size: null,
    preset_id: null,
    days: null,
    hours: null,
    pax: null,
    notes: null,
    confidence: c.confidence,
    origin: 'extracted',
  }));

  const pax = paxChip ? Number(paxChip.label.replace(/\D/g, '')) || null : null;

  return JobSpecSchema.parse({
    schema_version: 1,
    title: `${venueChip?.label ?? 'Demo'} ${pax ? `— ${pax} pax` : ''}`.trim(),
    event_type: null,
    venue: venueChip ? { label: venueChip.label, city: null } : null,
    show_dates: dateChip ? dateChip.label.split(',').map((s) => s.trim()) : [],
    rehearsal_dates: [],
    pax,
    hours_per_day: null,
    flags: {},
    client_label: 'Client A',
    language: 'mixed',
    field_confidence: {},
    assumptions: [],
    next_line_seq: lines.length + 1,
    lines,
  });
}

void findAmbiguities;
void askQuestion;
void prematch;
void VerticalConfig;
