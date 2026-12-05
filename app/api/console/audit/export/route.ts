/**
 * GET /api/console/audit/export — CSV export of the workspace audit
 * trail (TECH §8.5, B77). Requires a signed-in member (same filters as
 * the /console/audit page). CSV columns: time_myt,type,source,job_id —
 * NO payload bodies (privacy: no transcripts, no PII).
 */

import { NextResponse } from 'next/server';
import { requireUser, HttpError } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { listWorkspaceEvents, auditCsv } from '@/lib/db/queries/audit';
import { catchToEnvelope } from '@/lib/api/envelope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse | Response> {
  try {
    const user = await requireUser();
    const db = getAdminClient();
    const { data: memberships } = await db.from('memberships').select('workspace_id').eq('user_id', user.id).order('created_at', { ascending: true });
    const wsId = ((memberships ?? []) as { workspace_id: string }[])[0]?.workspace_id;
    if (!wsId) throw new HttpError(403, 'FORBIDDEN', 'Not a workspace member.');

    const url = new URL(request.url);
    const events = await listWorkspaceEvents(wsId, {
      jobId: url.searchParams.get('job') ?? undefined,
      type: url.searchParams.get('type') ?? undefined,
      source: url.searchParams.get('source') ?? undefined,
      from: url.searchParams.get('from') ?? undefined,
      to: url.searchParams.get('to') ?? undefined,
    });

    const csv = auditCsv(events);
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="setia-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return catchToEnvelope(err, 'GET /api/console/audit/export');
  }
}
