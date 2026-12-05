/**
 * GET /api/runs/:runId/stream (owner) — TECH §7.3.
 * text/event-stream. Executes the run if queued (atomic claim) through the
 * shared pipeline service, else tails the stored events. maxDuration 300.
 */

import { after } from 'next/server';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { requireUser } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { sseResponse } from '@/lib/sse';
import type { PipelineEvent, Emit } from '@/lib/pipeline/emitter';
import { serviceDeps } from '@/lib/pipeline/deps';
import { applyChange, startNote, type Actor, type Outcome } from '@/lib/pipeline/service';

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

    const { data: run, error: runErr } = await db.from('pipeline_runs').select('*').eq('id', runId).maybeSingle();
    if (runErr || !run) return errorResponse(404, 'NOT_FOUND', 'Run not found.', 'Run tidak dijumpai.');
    const runRow = run as RunRow;
    const { data: membership } = await db
      .from('memberships')
      .select('role, is_team')
      .eq('workspace_id', runRow.workspace_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!membership) return errorResponse(403, 'FORBIDDEN', 'Not a member of this workspace.');
    const actor: Actor = { userId: user.id, isTeam: Boolean((membership as { is_team: boolean }).is_team) };

    const lastEventId = Number(request.headers.get('last-event-id') ?? '0') || 0;

    if (await claimRun(runId)) {
      const queue: PipelineEvent[] = [];
      let wake: () => void = () => {};
      let finished = false;
      let seq = 0;
      let writes: Promise<unknown> = Promise.resolve();
      const emit: Emit = (e) => {
        queue.push(e);
        wake();
        const row = { run_id: runId, seq: (seq += 1), type: e.type, payload: e as unknown as Record<string, unknown> };
        writes = writes.then(async () => {
          const { error } = await db.from('pipeline_run_events').insert(row);
          if (error) console.error(JSON.stringify({ level: 'error', msg: 'run_event_failed', detail: error.message }));
        });
      };

      // the run finishes even if the browser disconnects
      const work = execute(runRow, actor, emit)
        .then(() => writes)
        .finally(() => {
          finished = true;
          wake();
        });
      after(work);

      return sseResponse(
        (async function* () {
          for (;;) {
            const e = queue.shift();
            if (e) yield e;
            else if (finished) return;
            else await new Promise<void>((resolve) => (wake = resolve));
          }
        })(),
      );
    }

    // tail mode: replay + poll while another request executes the run
    return sseResponse(
      (async function* () {
        let seen = lastEventId;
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
            yield { ...r.payload, type: r.type } as unknown as PipelineEvent;
          }
          if (rows.length > 0) continue;
          const { data: rr } = await db.from('pipeline_runs').select('status').eq('id', runId).maybeSingle();
          const status = (rr as { status: string } | null)?.status;
          if (!status || status === 'done' || status === 'failed') return;
          await new Promise((r) => setTimeout(r, 1_000));
        }
      })(),
    );
  } catch (err) {
    return catchToEnvelope(err, 'GET /api/runs/:id/stream');
  }
}

/** Run one queued web note end to end. Never throws: failures become run.error. */
async function execute(run: RunRow, actor: Actor, emit: Emit): Promise<void> {
  const db = getAdminClient();
  const t0 = Date.now();
  let status: 'done' | 'failed' = 'done';
  let audioPath: string | null = null;
  let jobId: string | null = run.job_id;
  const error = (code: string, message: string, message_ms: string) => {
    status = 'failed';
    emit({ type: 'run.error', at: new Date().toISOString(), code, message, message_ms, retryable: true });
  };
  try {
    emit({ type: 'run.started', at: new Date().toISOString(), run_id: run.id, kind: run.kind });
    const { data: inbound, error: inErr } = await db.from('inbound_messages').select('*').eq('id', run.inbound_message_id ?? '').maybeSingle();
    if (inErr || !inbound) return error('INTERNAL', 'Run input missing.', 'Input run tiada.');
    const ib = inbound as { id: string; kind: string; transcript_redacted: string | null; audio_path: string | null; audio_mime: string | null; received_at: string };

    let note: { text: string } | { audio: { bytes: Uint8Array; mime: string } };
    if (ib.kind === 'voice') {
      audioPath = ib.audio_path;
      const dl = audioPath ? await db.storage.from('audio-temp').download(audioPath) : null;
      if (!dl || dl.error || !dl.data) return error('INTERNAL', 'The audio is no longer available — send it again.', 'Audio tiada — hantar semula.');
      note = { audio: { bytes: new Uint8Array(await dl.data.arrayBuffer()), mime: ib.audio_mime ?? 'audio/ogg' } };
    } else {
      note = { text: ib.transcript_redacted ?? '' };
    }

    const common = {
      workspaceId: run.workspace_id,
      actor,
      channel: 'web' as const,
      receivedAt: new Date(ib.received_at),
      inboundId: ib.id,
      runId: run.id,
      ...note,
    };
    const outcome: Outcome =
      run.kind === 'change' && run.job_id
        ? await applyChange(serviceDeps(emit), { ...common, jobId: run.job_id })
        : await startNote(serviceDeps(emit), { ...common, mode: run.kind === 'auto' ? 'auto' : 'new' });

    if (outcome.kind === 'draft' || outcome.kind === 'question') jobId = outcome.jobId;
    if (outcome.kind === 'failed') error('EXTRACTION_FAILED', outcome.message, outcome.message_ms);
    if (outcome.kind === 'no_rate_card') error('NO_RATE_CARD', 'Set up your rate card first.', 'Sediakan rate card dahulu.');
    if (outcome.kind === 'ask_target') error('JOB_TARGET_UNCLEAR', 'This looks like a change — open the job and use "Add change".', 'Ini nampak macam perubahan — buka kerja dan guna "Add change".');
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'run_failed', run_id: run.id, detail: (err as Error).message }));
    error('PIPELINE_ERROR', 'Something went wrong. Try again.', 'Ada masalah. Cuba lagi.');
  } finally {
    if (audioPath) {
      // FR-3: raw audio never outlives the run
      const rm = await db.storage.from('audio-temp').remove([audioPath]);
      if (!rm.error) await db.from('inbound_messages').update({ audio_path: null, audio_deleted_at: new Date().toISOString() }).eq('id', run.inbound_message_id ?? '');
    }
    emit({ type: 'run.done', at: new Date().toISOString(), timings_ms: { total: Date.now() - t0 }, ...(jobId ? { job_id: jobId } : {}) });
    await db.from('pipeline_runs').update({ status }).eq('id', run.id);
  }
}

/** Atomic claim: queued → running. Returns true when this call claimed it. */
async function claimRun(runId: string): Promise<boolean> {
  const { data } = await getAdminClient()
    .from('pipeline_runs')
    .update({ status: 'running' })
    .eq('id', runId)
    .eq('status', 'queued')
    .select('id')
    .maybeSingle();
  return Boolean(data);
}
