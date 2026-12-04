/**
 * GET /api/workspaces/:id/ratecard/import/:importId — TECH §7.11, B78.
 * Owner/manager. → { status, proposed: ImportProposal } for the review
 * page. 404 when the import belongs to another workspace (no leaks).
 */

import { NextResponse } from 'next/server';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string; importId: string }> }): Promise<NextResponse> {
  try {
    const { id: workspaceId, importId } = await ctx.params;
    await assertMember(workspaceId, ['owner', 'manager']);

    const db = getAdminClient();
    const { data: row } = await db
      .from('ratecard_imports')
      .select('status, proposed, workspace_id')
      .eq('id', importId)
      .maybeSingle();
    if (!row || (row as { workspace_id: string }).workspace_id !== workspaceId) {
      return errorResponse(404, 'NOT_FOUND', 'Import not found.', 'Import tidak dijumpai.');
    }
    const r = row as { status: string; proposed: unknown };
    return NextResponse.json(
      { status: r.status, proposed: r.proposed },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'GET /api/workspaces/:id/ratecard/import/:importId');
  }
}
