/**
 * DELETE /api/jobs/:id — TECH §7.12, B58 (FR-35 data deletion).
 * Owner only. Removes Storage objects under quotes/{ws}/{job}/, then
 * rpc('delete_job') (§3.3: cascades versions, transcripts, events).
 * → 204. Event job.deleted (payload job_short_id only, job_id null).
 */

import { NextResponse } from 'next/server';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const db = getAdminClient();

    const { data: job } = await db.from('jobs').select('id, workspace_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { id: string; workspace_id: string };
    const membership = await assertMember(jobRow.workspace_id, ['owner']);

    // 1. Storage objects (best-effort: list then remove)
    const prefix = `quotes/${jobRow.workspace_id}/${jobId}/`;
    try {
      const { data: objects } = await db.storage.from('quotes').list(`${jobRow.workspace_id}/${jobId}`);
      const paths = ((objects ?? []) as { name: string }[]).map((o) => `${prefix}${o.name}`);
      if (paths.length > 0) {
        await db.storage.from('quotes').remove(paths);
      }
    } catch {
      // Storage may be empty/unavailable; the RPC still deletes DB rows
    }

    // 2. log the deletion event BEFORE the job row disappears (job_id null —
    // the row is gone, no FK)
    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      job_id: null,
      type: 'job.deleted',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_short_id: jobId.slice(0, 8) },
    });

    // 3. rpc delete_job (§3.3 purge-safe cascade)
    const { error: rpcErr } = await db.rpc('delete_job', { p_job: jobId });
    if (rpcErr) throw new Error(rpcErr.message);

    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return catchToEnvelope(err, 'DELETE /api/jobs/:id');
  }
}
