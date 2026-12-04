/**
 * GET /api/runs/:runId/stream (owner) — TECH §7.3, B39.
 * text/event-stream. Each SSE message: id/event/data. Last-Event-ID resume.
 * Heartbeat comment every 15 s. Executes the run if queued (atomic claim),
 * else tails existing events. maxDuration 300 (ASR + LLM).
 *
 * The event source is the pipeline core (B37) wired to a DB-backed
 * emitter: events persist to pipeline_run_events as they stream.
 */

import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { requireUser } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { runPipelineCore, type RunOptions } from '@/lib/pipeline/run';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { sseResponse } from '@/lib/sse';
import type { PipelineEvent, Emit } from '@/lib/pipeline/emitter';
import { getASR, getLLM } from '@/lib/ai/provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type RunRow = {
  id: string;
  workspace_id: string;
  inbound_message_id: string | null;
  job_id: string | null;
  kind: 'new_job' | 'change' | 'auto';
  status: 'queued' | 'running' | 'done' | 'failed';
};

export async function GET(request: Request, ctx: { params: Promise<{ runId: string }> }): Promise<Response> {
  try {
    const { runId } = await ctx.params;
    const user = await requireUser();
    const db = getAdminClient();

    // Load the run + verify membership
    const { data: run, error: runErr } = await db.from('pipeline_runs').select('*').eq('id', runId).maybeSingle();
    if (runErr || !run) {
      return errorResponse(404, 'NOT_FOUND', 'Run not found.', 'Run tidak dijumpai.');
    }
    const runRow = run as RunRow;
    const { data: membership } = await db
      .from('memberships')
      .select('role')
      .eq('workspace_id', runRow.workspace_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!membership) {
      return errorResponse(403, 'FORBIDDEN', 'Not a member of this workspace.');
    }

    const lastEventId = Number(request.headers.get('last-event-id') ?? '0') || 0;

    // Existing events for resume/tail (columns per 0001: seq, type, payload)
    const { data: existing } = await db
      .from('pipeline_run_events')
      .select('seq, type, payload')
      .eq('run_id', runId)
      .order('seq', { ascending: true });

    const pending: PipelineEvent[] = [];
    for (const row of (existing ?? []) as { seq: number; type: string; payload: Record<string, unknown> }[]) {
      if (row.seq > lastEventId) pending.push({ type: row.type, ...row.payload } as unknown as PipelineEvent);
    }

    // Execute if queued (atomic claim)
    const claimed = await claimRun(runId);
    const shouldRun = claimed && runRow.kind === 'new_job';

    let seq = lastEventId + pending.length;

    async function* stream(): AsyncGenerator<PipelineEvent, void, unknown> {
      for (const e of pending) yield e;
      if (shouldRun) {
        const queue: PipelineEvent[] = [];
        const emit: Emit = (e) => {
          queue.push(e);
          seq += 1;
          void db.from('pipeline_run_events').insert({
            run_id: runId,
            seq,
            type: e.type,
            payload: e as unknown as Record<string, unknown>,
          });
          void db.from('events').insert({
            workspace_id: runRow.workspace_id,
            type: eventLogType(e),
            source: 'team_test', // corrected by the DB adapter from memberships.is_team
            payload: { run_id: runId },
          });
        };
        const { data: ws } = await db.from('workspaces').select('slug').eq('id', runRow.workspace_id).maybeSingle();
        const data = ws ? await loadWorkspace((ws as { slug: string }).slug, db) : null;
        const { data: inbound } = await db
          .from('inbound_messages')
          .select('*')
          .eq('id', runRow.inbound_message_id ?? '')
          .maybeSingle();
        if (data && inbound) {
          const ib = inbound as { kind: string; transcript_redacted: string | null; audio_path: string | null; audio_mime: string | null };
          const opts: RunOptions = {
            runId,
            runKind: runRow.kind,
            input: {
              kind: ib.kind === 'voice' ? 'voice' : 'text',
              ...(ib.transcript_redacted !== null ? { text: ib.transcript_redacted } : {}),
              channel: 'web',
              message_date: new Date().toISOString().slice(0, 10),
              message_weekday: 'Friday',
              client_label: 'Client A',
            },
            ctx: {
              workspace_name: data.workspace.name,
              vertical_label: (data.workspace.config as { vertical_label?: string })?.vertical_label ?? '',
              is_demo: false,
              config: data.workspace.config ?? {},
              extraction_hints: (data.workspace.config as { extraction_hints?: string[] })?.extraction_hints ?? [],
              catalogue: data.catalogue,
              rules: data.rules,
              inventory: data.inventory,
              allocations: data.allocations,
            },
            asrProvider: getASR(),
            llmProvider: getLLM(),
            hooks: {
              paymentsFor: () => [] as number[],
              nextQuestionId: () => crypto.randomUUID(),
              setRunStatus: async (status) => {
                await db.from('pipeline_runs').update({ status }).eq('id', runId);
              },
            },
          };
          await runPipelineCore(opts, emit);
          while (queue.length > 0) {
            const e = queue.shift()!;
            yield e;
          }
          return;
        }
        yield { type: 'run.error', at: new Date().toISOString(), code: 'INTERNAL', message: 'Run input missing.', message_ms: 'Input run tiada.', retryable: false };
        return;
      }
      // tail mode: poll for new rows while the run is active
      let seen = lastEventId + pending.length;
      for (;;) {
        const { data: more } = await db
          .from('pipeline_run_events')
          .select('seq, type, payload')
          .eq('run_id', runId)
          .gt('seq', seen)
          .order('seq', { ascending: true });
        const rows = (more ?? []) as { seq: number; type: string; payload: Record<string, unknown> }[];
        for (const r of rows) {
          seen = r.seq;
          yield { type: r.type, ...r.payload } as unknown as PipelineEvent;
        }
        if (rows.length > 0) continue;
        const { data: rr } = await db.from('pipeline_runs').select('status').eq('id', runId).maybeSingle();
        const status = (rr as { status: string } | null)?.status;
        if (status === 'done' || status === 'failed') return;
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }

    return sseResponse(stream());
  } catch (err) {
    return catchToEnvelope(err, 'GET /api/runs/:id/stream');
  }
}

/** Atomic claim: queued → running. Returns true when this call claimed it. */
async function claimRun(runId: string): Promise<boolean> {
  const db = getAdminClient();
  const { data } = await db
    .from('pipeline_runs')
    .update({ status: 'running' })
    .eq('id', runId)
    .eq('status', 'queued')
    .select('id')
    .maybeSingle();
  return Boolean(data);
}

/** Map a pipeline event to the events.type catalogue (§11.6). */
function eventLogType(e: PipelineEvent): string {
  switch (e.type) {
    case 'run.started': return 'input.received';
    case 'asr.done': return 'asr.completed';
    case 'question': return 'question.asked';
    case 'draft.ready': return 'quote.version_created';
    case 'run.error': return 'extraction.failed';
    default: return 'extraction.completed';
  }
}
