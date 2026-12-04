/**
 * DELETE /api/workspaces/:id — TECH §7.12, B58 (FR-35).
 * Owner only; body { confirm_slug } must equal the workspace slug. Demo
 * workspaces and BUKTI_WORKSPACE_ID reject unless ?force=1 from a team
 * member. Removes every Storage object under {ws}/ in all buckets, then
 * rpc('delete_workspace') → 204.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { serverEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ confirm_slug: z.string().min(1).max(64) });

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: workspaceId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    const db = getAdminClient();
    const { data: ws } = await db
      .from('workspaces')
      .select('id, slug, is_demo')
      .eq('id', workspaceId)
      .maybeSingle();
    if (!ws) return errorResponse(404, 'NOT_FOUND', 'Workspace not found.', 'Ruang kerja tidak dijumpai.');
    const wsRow = ws as { id: string; slug: string; is_demo: boolean };
    const membership = await assertMember(wsRow.id, ['owner']);

    if (parsed.data.confirm_slug !== wsRow.slug) {
      return errorResponse(400, 'BAD_CONFIRM', 'Type the workspace slug to confirm.', 'Taip slug ruang kerja untuk sahkan.');
    }

    const force = new URL(request.url).searchParams.get('force') === '1';
    const isBukti = serverEnv().BUKTI_WORKSPACE_ID === workspaceId;
    if ((wsRow.is_demo || isBukti) && !(force && membership.is_team)) {
      return errorResponse(403, 'FORBIDDEN', 'This workspace cannot be deleted.', 'Ruang kerja ini tidak boleh dipadam.');
    }

    // 1. Storage objects under {ws}/ in all buckets (best-effort)
    try {
      const { data: buckets } = await db.storage.listBuckets();
      for (const bucket of (buckets ?? []) as { name: string }[]) {
        const { data: objects } = await db.storage.from(bucket.name).list(workspaceId);
        const paths = ((objects ?? []) as { name: string }[]).map((o) => `${workspaceId}/${o.name}`);
        if (paths.length > 0) {
          await db.storage.from(bucket.name).remove(paths);
        }
      }
    } catch {
      // Storage may be empty/unavailable; the RPC still cascades DB rows
    }

    // 2. rpc delete_workspace (§3.3)
    const { error: rpcErr } = await db.rpc('delete_workspace', { p_ws: workspaceId });
    if (rpcErr) throw new Error(rpcErr.message);

    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return catchToEnvelope(err, 'DELETE /api/workspaces/:id');
  }
}
