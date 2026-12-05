/**
 * POST /api/jobs/:id/answer — TECH §7.4.
 * Body { question_id, option_id? | free_text? } (exactly one). Thin wrapper
 * over the shared pipeline service.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { outcomeError } from '@/lib/api/outcome';
import { serviceDeps } from '@/lib/pipeline/deps';
import { answerQuestion } from '@/lib/pipeline/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z
  .object({
    question_id: z.string().uuid(),
    option_id: z.string().max(64).optional(),
    free_text: z.string().max(2_000).optional(),
  })
  .refine((b) => (b.option_id ? 1 : 0) + (b.free_text ? 1 : 0) === 1, {
    message: 'exactly one of option_id / free_text',
  });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');

    const { data: job } = await getAdminClient().from('jobs').select('workspace_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const workspaceId = (job as { workspace_id: string }).workspace_id;
    const membership = await assertMember(workspaceId, ['owner', 'manager']);

    const outcome = await answerQuestion(serviceDeps(), {
      workspaceId,
      actor: { userId: membership.user_id, isTeam: membership.is_team },
      channel: 'web',
      questionId: parsed.data.question_id,
      ...(parsed.data.option_id ? { optionId: parsed.data.option_id } : {}),
      ...(parsed.data.free_text ? { freeText: parsed.data.free_text } : {}),
    });
    const err = outcomeError(outcome, 'ANSWER_FAILED');
    if (err) return err;

    return NextResponse.json(
      {
        ok: true,
        next_question: outcome.kind === 'question' ? outcome.question : null,
        totals: outcome.kind === 'draft' ? outcome.result.totals : null,
        can_approve: outcome.kind === 'draft' ? outcome.result.can_approve : false,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/answer');
  }
}
