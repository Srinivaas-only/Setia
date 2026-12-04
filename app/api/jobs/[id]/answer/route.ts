/**
 * POST /api/jobs/:id/answer — TECH §7.4, B39.
 * Body { question_id: uuid, option_id?: string, free_text?: string }
 * (exactly one of option_id / free_text). Applies the answer via the
 * answer flow (B38), re-prices, persists the next question or the new
 * version, marks the question answered, and returns the outcome.
 *
 * Column names per migration 0001: questions.ambiguity_code / prompt /
 * options; quote_versions.snapshot + money columns + rate_card_id +
 * engine_version; jobs.spec.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { answerFlow, type OpenQuestion } from '@/lib/pipeline/answer';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { getLLM } from '@/lib/ai/provider';
import { ENGINE_VERSION } from '@/lib/engine/version';
import type { JobSpec } from '@/lib/domain/jobspec';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';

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
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    const db = getAdminClient();

    const { data: job } = await db.from('jobs').select('workspace_id, spec, current_version_id').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; spec: JobSpec; current_version_id: string | null };
    const membership = await assertMember(jobRow.workspace_id);

    const { data: q } = await db.from('questions').select('*').eq('id', parsed.data.question_id).maybeSingle();
    if (!q || (q as { job_id: string }).job_id !== jobId) {
      return errorResponse(404, 'NOT_FOUND', 'Question not found.', 'Soalan tidak dijumpai.');
    }
    const qRow = q as unknown as {
      id: string;
      ambiguity_code: string;
      prompt: string;
      options: { id: string; label: string; ops: OpenQuestion['options'][number]['ops'] }[];
      status: string;
      field_path: string;
    };
    if (qRow.status !== 'open') {
      return errorResponse(409, 'STALE_VERSION', 'Question already answered.', 'Soalan telah dijawab.');
    }

    const { data: ws } = await db.from('workspaces').select('slug, is_demo').eq('id', jobRow.workspace_id).maybeSingle();
    if (!ws) return errorResponse(500, 'INTERNAL', 'Workspace missing.');
    const data = await loadWorkspace((ws as { slug: string }).slug, db);
    if (!data) return errorResponse(500, 'INTERNAL', 'Workspace data missing.');

    const { data: rc } = await db
      .from('rate_cards')
      .select('id')
      .eq('workspace_id', jobRow.workspace_id)
      .eq('is_active', true)
      .maybeSingle();

    const openQuestion: OpenQuestion = {
      id: qRow.id,
      code: qRow.ambiguity_code,
      question: qRow.prompt,
      options: qRow.options ?? [],
    };

    const spec = JobSpecSchema.parse(jobRow.spec);
    const { data: payments } = await db.from('payments').select('amount_sen').eq('job_id', jobId);
    const paymentsSen = ((payments ?? []) as { amount_sen: number }[]).map((p) => Number(p.amount_sen));

    const result = await answerFlow(
      spec,
      openQuestion,
      parsed.data,
      {
        workspace_name: data.workspace.name,
        vertical_label: (data.workspace.config as { vertical_label?: string })?.vertical_label ?? '',
        is_demo: Boolean((ws as { is_demo: boolean }).is_demo),
        config: data.workspace.config ?? {},
        extraction_hints: (data.workspace.config as { extraction_hints?: string[] })?.extraction_hints ?? [],
        catalogue: data.catalogue,
        rules: data.rules,
        inventory: data.inventory,
        allocations: data.allocations,
      },
      getLLM(),
      paymentsSen,
      1,
      (e) => {
        void e;
      },
      () => crypto.randomUUID(),
    );
    if (!result.ok) {
      return errorResponse(422, 'ANSWER_FAILED', result.detail, 'Jawapan gagal diproses.');
    }

    // mark the question answered + persist the updated spec
    await db
      .from('questions')
      .update({ status: 'answered', answered_at: new Date().toISOString(), answer: parsed.data })
      .eq('id', qRow.id);
    await db.from('jobs').update({ spec: result.spec, updated_at: new Date().toISOString() }).eq('id', jobId);
    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      type: 'question.answered',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_id: jobId, question_id: qRow.id },
    });

    if (result.nextQuestion) {
      await db.from('questions').insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        ambiguity_code: result.nextQuestion.code,
        field_path: '',
        prompt: result.nextQuestion.question,
        options: result.nextQuestion.options.map((o) => ({ id: o.id, label: o.label, ops: [] })),
        status: 'open',
      });
    } else {
      // version-ready: create quote version v{n+1} (columns per 0001)
      const { count } = await db.from('quote_versions').select('id', { count: 'exact', head: true }).eq('job_id', jobId);
      const version = (count ?? 0) + 1;
      const t = result.priced.totals;
      const { data: newVersion } = await db
        .from('quote_versions')
        .insert({
          workspace_id: jobRow.workspace_id,
          job_id: jobId,
          version,
          parent_version_id: jobRow.current_version_id ?? null,
          spec: result.spec,
          snapshot: result.priced,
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
      await db.from('jobs').update({ status: 'draft_ready', current_version_id: newVersion?.id ?? null }).eq('id', jobId);
    }

    return NextResponse.json(
      {
        ok: true,
        next_question: result.nextQuestion ?? null,
        totals: result.priced.totals,
        can_approve: result.priced.can_approve,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/answer');
  }
}
