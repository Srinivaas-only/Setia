/**
 * POST /api/jobs/:id/ops — TECH §7.5, B39. Manual ops from console edits.
 * Body { base_version_id: uuid, ops: ChangeOp[] }. 409 STALE_VERSION when
 * base_version_id is not the current draft. Applies via engine applyOps,
 * re-prices, persists v(n+1). Columns per migration 0001.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { ChangeOp } from '@/lib/domain/ops';
import { applyOps } from '@/lib/engine/apply-ops';
import { priceQuote } from '@/lib/engine/pricing';
import { ENGINE_VERSION } from '@/lib/engine/version';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { JobSpec as JobSpecSchema, type JobSpec } from '@/lib/domain/jobspec';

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
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid ops.', 'Ops tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id, spec, current_version_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; spec: JobSpec; current_version_id: string | null };
    const membership = await assertMember(jobRow.workspace_id, ['owner', 'manager']);

    // STALE_VERSION check (§7.5)
    if (jobRow.current_version_id && parsed.data.base_version_id !== jobRow.current_version_id) {
      return errorResponse(409, 'STALE_VERSION', 'A newer draft exists — review it.', 'Draf lebih baru wujud — semak semula.');
    }

    const { data: ws } = await db.from('workspaces').select('slug').eq('id', jobRow.workspace_id).maybeSingle();
    if (!ws) return errorResponse(500, 'INTERNAL', 'Workspace missing.');
    const data = await loadWorkspace((ws as { slug: string }).slug, db);
    if (!data) return errorResponse(500, 'INTERNAL', 'Workspace data missing.');
    const { data: rc } = await db.from('rate_cards').select('id').eq('workspace_id', jobRow.workspace_id).eq('is_active', true).maybeSingle();

    const spec = JobSpecSchema.parse(jobRow.spec);
    const { spec: nextSpec, rejected } = applyOps(spec, parsed.data.ops, data.catalogue, data.rules);

    const { data: payments } = await db.from('payments').select('amount_sen').eq('job_id', jobId);
    const paymentsSen = ((payments ?? []) as { amount_sen: number }[]).map((p) => Number(p.amount_sen));
    const priced = priceQuote({ spec: nextSpec, catalogue: data.catalogue, rules: data.rules, payments_sen: paymentsSen });

    const { count: versionCount } = await db.from('quote_versions').select('id', { count: 'exact', head: true }).eq('job_id', jobId);
    const version = (versionCount ?? 0) + 1;
    const t = priced.totals;
    const { data: newVersion } = await db
      .from('quote_versions')
      .insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        version,
        parent_version_id: jobRow.current_version_id ?? null,
        spec: nextSpec,
        snapshot: priced,
        subtotal_sen: t.subtotal_sen,
        tax_sen: t.tax_sen,
        total_sen: t.total_sen,
        deposit_required_sen: t.deposit_required_sen,
        amount_paid_sen: t.amount_paid_sen,
        balance_due_sen: t.balance_due_sen,
        rate_card_id: (rc as { id: string } | null)?.id ?? '00000000-0000-0000-0000-000000000000',
        engine_version: ENGINE_VERSION,
        source: membership.is_team ? 'team_test' : 'real_user',
      })
      .select('id')
      .single();
    await db.from('jobs').update({ spec: nextSpec, current_version_id: newVersion?.id ?? null, updated_at: new Date().toISOString() }).eq('id', jobId);
    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      type: 'quote.version_created',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_id: jobId, version, manual: true },
    });

    return NextResponse.json(
      { ok: true, version, totals: priced.totals, rejected },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/ops');
  }
}
