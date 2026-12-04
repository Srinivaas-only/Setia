/**
 * POST /api/jobs/:id/feedback — TECH §7.8, B66. Field-level extraction
 * feedback marks: body { quote_version_id, marks: [{field_path, correct,
 * corrected_value?}] } → 204. One extraction.field_marked event per mark
 * (source per membership; feeds /bukti accuracy + the eval set).
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Mark = z.object({
  field_path: z.string().min(1).max(80),
  correct: z.boolean(),
  corrected_value: z.union([z.string().max(200), z.number(), z.null()]).optional(),
});

const Body = z.object({
  quote_version_id: z.string().uuid(),
  marks: z.array(Mark).min(1).max(60),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid marks.', 'Tanda tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string };
    const membership = await assertMember(jobRow.workspace_id);

    // version must belong to this job
    const { data: version } = await db
      .from('quote_versions')
      .select('id')
      .eq('id', parsed.data.quote_version_id)
      .eq('job_id', jobId)
      .maybeSingle();
    if (!version) {
      return errorResponse(404, 'NOT_FOUND', 'Version not found for this job.', 'Versi tidak dijumpai.');
    }

    const source = membership.is_team ? 'team_test' : 'real_user';
    await db.from('events').insert(
      parsed.data.marks.map((m) => ({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        quote_version_id: parsed.data.quote_version_id,
        type: 'extraction.field_marked',
        source,
        payload: {
          job_id: jobId,
          quote_version_id: parsed.data.quote_version_id,
          field_path: m.field_path,
          correct: m.correct,
          ...(m.corrected_value !== undefined ? { corrected_value: m.corrected_value } : {}),
        },
      })),
    );

    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/feedback');
  }
}
