/**
 * POST /api/jobs/:id/change — TECH §7.5, B39.
 * Body { transcript: string }. Runs the change flow (B38): prompt (b) →
 * applyOps → v(n+1) + diff. Returns { version, totals, diff_summary }.
 * Columns per migration 0001 (quote_versions.snapshot + money columns +
 * rate_card_id + engine_version, parent_version_id).
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { changeFlow } from '@/lib/pipeline/change';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { getLLM } from '@/lib/ai/provider';
import { priceQuote } from '@/lib/engine/pricing';
import { ENGINE_VERSION } from '@/lib/engine/version';
import { JobSpec as JobSpecSchema, type JobSpec } from '@/lib/domain/jobspec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({ transcript: z.string().min(1).max(4_000) });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id, spec, approved_version_id, current_version_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; spec: JobSpec; approved_version_id: string | null; current_version_id: string | null };
    const membership = await assertMember(jobRow.workspace_id);

    const { data: openQ } = await db.from('questions').select('id').eq('job_id', jobId).eq('status', 'open').maybeSingle();
    if (openQ) {
      return errorResponse(409, 'OPEN_QUESTION', 'Answer the open question first.', 'Jawab soalan terbuka dahulu.');
    }

    const { data: ws } = await db.from('workspaces').select('slug, is_demo').eq('id', jobRow.workspace_id).maybeSingle();
    if (!ws) return errorResponse(500, 'INTERNAL', 'Workspace missing.');
    const data = await loadWorkspace((ws as { slug: string }).slug, db);
    if (!data) return errorResponse(500, 'INTERNAL', 'Workspace data missing.');
    const { data: rc } = await db.from('rate_cards').select('id').eq('workspace_id', jobRow.workspace_id).eq('is_active', true).maybeSingle();

    const spec = JobSpecSchema.parse(jobRow.spec);

    const { data: payments } = await db.from('payments').select('amount_sen').eq('job_id', jobId);
    const paymentsSen = ((payments ?? []) as { amount_sen: number }[]).map((p) => Number(p.amount_sen));

    let lastApproved = null as ReturnType<typeof priceQuote> | null;
    if (jobRow.approved_version_id) {
      const { data: av } = await db.from('quote_versions').select('snapshot').eq('id', jobRow.approved_version_id).maybeSingle();
      if (av) lastApproved = (av as { snapshot: ReturnType<typeof priceQuote> }).snapshot;
    }
    const { count: versionCount } = await db.from('quote_versions').select('id', { count: 'exact', head: true }).eq('job_id', jobId);
    const fromVersion = versionCount ?? 0;

    const workspaceCtx = {
      workspace_name: data.workspace.name,
      vertical_label: (data.workspace.config as { vertical_label?: string })?.vertical_label ?? '',
      is_demo: Boolean((ws as { is_demo: boolean }).is_demo),
      config: data.workspace.config ?? {},
      extraction_hints: (data.workspace.config as { extraction_hints?: string[] })?.extraction_hints ?? [],
      catalogue: data.catalogue,
      rules: data.rules,
      inventory: data.inventory,
      allocations: data.allocations,
    };

    const result = await changeFlow(
      parsed.data.transcript,
      {
        workspace_name: workspaceCtx.workspace_name,
        vertical_label: workspaceCtx.vertical_label,
        catalogue: data.catalogue,
        job: spec,
        message_date: new Date().toISOString().slice(0, 10),
        message_weekday: 'Friday',
      },
      workspaceCtx,
      getLLM(),
      (e) => {
        void e;
      },
      {
        payments_sen: paymentsSen,
        lastApproved,
        fromVersion,
        createQuoteVersion: (v2Spec) => {
          void v2Spec;
          return { id: 'pending', version: fromVersion + 1 };
        },
      },
    );
    if (!result.ok) {
      return errorResponse(422, 'CHANGE_FAILED', result.detail, 'Perubahan gagal diproses.');
    }

    const priced = priceQuote({ spec: result.spec, catalogue: data.catalogue, rules: data.rules, payments_sen: paymentsSen });
    const t = priced.totals;
    const { data: newVersion } = await db
      .from('quote_versions')
      .insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        version: fromVersion + 1,
        parent_version_id: jobRow.current_version_id ?? null,
        spec: result.spec,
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
    await db.from('jobs').update({ spec: result.spec, current_version_id: newVersion?.id ?? null, status: 'draft_ready', updated_at: new Date().toISOString() }).eq('id', jobId);
    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      type: 'change.applied',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_id: jobId, version: fromVersion + 1 },
    });

    return NextResponse.json(
      {
        ok: true,
        version: fromVersion + 1,
        totals: priced.totals,
        diff_summary: result.diff?.summary ?? null,
        ops_applied: result.applied.length,
        ops_rejected: result.rejected.length,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/change');
  }
}
