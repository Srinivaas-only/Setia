/**
 * POST /api/jobs/:id/change — TECH §7.5.
 * Body { transcript }. Thin wrapper over the shared pipeline service:
 * ops → v(n+1) + diff, or one clarifying question.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { outcomeError } from '@/lib/api/outcome';
import { serviceDeps } from '@/lib/pipeline/deps';
import { applyChange } from '@/lib/pipeline/service';
import { redact } from '@/lib/privacy/redact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({ transcript: z.string().min(1).max(4_000) });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');

    const { data: job } = await getAdminClient().from('jobs').select('workspace_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const workspaceId = (job as { workspace_id: string }).workspace_id;
    const membership = await assertMember(workspaceId, ['owner', 'manager']);

    const outcome = await applyChange(serviceDeps(), {
      workspaceId,
      actor: { userId: membership.user_id, isTeam: membership.is_team },
      channel: 'web',
      jobId,
      transcript: redact(parsed.data.transcript),
    });
    const err = outcomeError(outcome, 'CHANGE_FAILED');
    if (err) return err;

    return NextResponse.json(
      outcome.kind === 'draft'
        ? { ok: true, version: outcome.version, totals: outcome.result.totals, diff_summary: outcome.diff?.summary ?? null, not_applied: outcome.notApplied }
        : { ok: true, next_question: outcome.kind === 'question' ? outcome.question : null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/change');
  }
}
