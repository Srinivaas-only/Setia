/**
 * POST /api/jobs/:id/subrental — TECH §7.8, B40.
 * Body { inventory_code } → { text }: templated sub-rental request draft
 * (no AI, no supplier contact data):
 * "Hi, need to sub-rent 8 × moving head (beam/spot) for 19 Dec 2026,
 * load-in morning, return 20 Dec. Please confirm availability and rate.
 * — {workspace}"
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { checkCapacity } from '@/lib/engine/capacity';
import { priceQuote } from '@/lib/engine/pricing';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { JobSpec as JobSpecSchema, type JobSpec } from '@/lib/domain/jobspec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ inventory_code: z.string().min(2).max(24) });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id, spec').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; spec: JobSpec };
    const membership = await assertMember(jobRow.workspace_id);

    const { data: ws } = await db.from('workspaces').select('slug, name').eq('id', jobRow.workspace_id).maybeSingle();
    if (!ws) return errorResponse(500, 'INTERNAL', 'Workspace missing.');
    const data = await loadWorkspace((ws as { slug: string }).slug, db);
    if (!data) return errorResponse(500, 'INTERNAL', 'Workspace data missing.');

    // run capacity to see the shortfall for this item
    const spec = JobSpecSchema.parse(jobRow.spec);
    const priced = priceQuote({ spec, catalogue: data.catalogue, rules: data.rules, payments_sen: [] });
    const report = checkCapacity({ result: priced, catalogue: data.catalogue, inventory: data.inventory, allocations: data.allocations });

    const inv = data.inventory.find((i) => i.code === parsed.data.inventory_code);
    if (!inv) {
      return errorResponse(404, 'NOT_FOUND', 'Inventory item not found.', 'Item inventori tidak dijumpai.');
    }
    const item = report.items.find((r) => r.inventory_code === inv.code);
    const quantity = item && item.max_shortfall > 0 ? item.max_shortfall : (item?.subrent?.quantity ?? 1);

    // dates: show window from spec dates
    const start = spec.show_dates[0] ?? '(date TBC)';
    const endDate = new Date(Date.parse(spec.show_dates[spec.show_dates.length - 1] ?? start) + 86_400_000)
      .toISOString()
      .slice(0, 10);

    const text =
      `Hi, need to sub-rent ${quantity} × ${inv.name} for ${start}, load-in morning, return ${endDate}. ` +
      `Please confirm availability and rate. — ${(ws as { name: string }).name}`;

    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      type: 'subrental.drafted',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_id: jobId, inventory_code: inv.code, quantity },
    });

    return NextResponse.json({ text }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/subrental');
  }
}
