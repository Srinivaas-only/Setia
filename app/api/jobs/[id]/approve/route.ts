/**
 * POST /api/jobs/:id/approve — TECH §7.6.
 * Body { quote_version_id, override_warnings? }. Thin wrapper over
 * lib/pipeline/approve (shared with the Telegram Approve button).
 * → 200 { approval_id, approved_at, reply_draft, pdf_url, public_url }.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { getLLM } from '@/lib/ai/provider';
import { approveVersion } from '@/lib/pipeline/approve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({
  quote_version_id: z.string().uuid(),
  override_warnings: z.array(z.string().max(80)).max(10).optional(),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const workspaceId = (job as { workspace_id: string }).workspace_id;
    const membership = await assertMember(workspaceId, ['owner', 'manager']);

    const result = await approveVersion(
      { db, llm: getLLM() },
      {
        versionId: parsed.data.quote_version_id,
        workspaceId,
        actor: { userId: membership.user_id, isTeam: membership.is_team },
        channel: 'web',
        ...(parsed.data.override_warnings ? { overrideWarnings: parsed.data.override_warnings } : {}),
      },
    );
    if (!result.ok) {
      if (result.code === 'NOT_APPROVABLE') {
        return NextResponse.json(
          { error: { code: result.code, message: result.message, message_ms: result.message_ms, unpriced: result.unpriced ?? [] } },
          { status: 422, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return errorResponse(result.status, result.code as 'NOT_FOUND', result.message, result.message_ms);
    }
    if (result.jobId !== jobId) return errorResponse(404, 'NOT_FOUND', 'Version not found for this job.');

    return NextResponse.json(
      {
        approval_id: result.approvalId,
        approved_at: result.approvedAt,
        reply_draft: result.replyDraft,
        pdf_url: `/api/quotes/${parsed.data.quote_version_id}/pdf`,
        public_url: result.publicUrl,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/approve');
  }
}
