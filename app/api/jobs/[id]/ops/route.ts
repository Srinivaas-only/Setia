/**
 * POST /api/jobs/:id/ops — TECH §7.5. Manual ops from console edits.
 * Body { base_version_id, ops }. 409 STALE_VERSION when base_version_id is
 * not the current draft.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { outcomeError } from '@/lib/api/outcome';
import { ChangeOp } from '@/lib/domain/ops';
import { serviceDeps } from '@/lib/pipeline/deps';
import { applyManualOps } from '@/lib/pipeline/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  base_version_id: z.string().uuid(),
  ops: z.array(ChangeOp).min(1).max(20),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) return errorResponse(400, 'BAD_REQUEST', 'Invalid ops.', 'Ops tidak sah.');

    const { data: job } = await getAdminClient().from('jobs').select('workspace_id, current_version_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; current_version_id: string | null };
    const membership = await assertMember(jobRow.workspace_id, ['owner', 'manager']);
    if (jobRow.current_version_id && parsed.data.base_version_id !== jobRow.current_version_id) {
      return errorResponse(409, 'STALE_VERSION', 'A newer draft exists — review it.', 'Draf lebih baru wujud — semak semula.');
    }

    const outcome = await applyManualOps(serviceDeps(), {
      workspaceId: jobRow.workspace_id,
      actor: { userId: membership.user_id, isTeam: membership.is_team },
      channel: 'web',
      jobId,
      ops: parsed.data.ops,
    });
    const err = outcomeError(outcome, 'CHANGE_FAILED');
    if (err) return err;
    if (outcome.kind !== 'draft') return errorResponse(422, 'CHANGE_FAILED', 'Edit not applied.');

    return NextResponse.json(
      { ok: true, version: outcome.version, totals: outcome.result.totals, rejected: outcome.rejected ?? [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/ops');
  }
}
