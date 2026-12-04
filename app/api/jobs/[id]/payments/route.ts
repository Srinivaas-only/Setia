/**
 * POST /api/jobs/:id/payments — TECH §7.8, B40.
 * Body { amount_sen, kind, received_on, note? } (no bank details; note
 * rejected if ≥ 8 consecutive digits). → 201 { payment, amount_paid_sen,
 * balance_due_sen, booking_status }. Event payment.recorded. Booking
 * promoted to confirmed when paid ≥ deposit required.
 *
 * Money rule: amount_sen is an integer — validated by Zod, never parsed.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { priceQuote } from '@/lib/engine/pricing';
import { loadWorkspace } from '@/lib/db/load-workspace';
import { JobSpec as JobSpecSchema, type JobSpec } from '@/lib/domain/jobspec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  amount_sen: z.number().int().positive(),
  kind: z.enum(['deposit', 'balance', 'other']),
  received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(140).refine((n) => !/\d{8,}/.test(n), 'no long digit runs in notes').optional(),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid payment.', 'Bayaran tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('workspace_id, spec').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as { workspace_id: string; spec: JobSpec };
    const membership = await assertMember(jobRow.workspace_id, ['owner', 'manager']);

    const { data: payment } = await db
      .from('payments')
      .insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        amount_sen: parsed.data.amount_sen,
        kind: parsed.data.kind,
        received_on: parsed.data.received_on,
        ...(parsed.data.note ? { note: parsed.data.note } : {}),
      })
      .select('id, amount_sen, kind, received_on')
      .single();

    // recompute balance vs current version (engine)
    const { data: ws } = await db.from('workspaces').select('slug').eq('id', jobRow.workspace_id).maybeSingle();
    const data = ws ? await loadWorkspace((ws as { slug: string }).slug, db) : null;
    const { data: payments } = await db.from('payments').select('amount_sen').eq('job_id', jobId);
    const paymentsSen = ((payments ?? []) as { amount_sen: number }[]).map((p) => Number(p.amount_sen));

    let balanceDue = null as number | null;
    let bookingStatus: string | null = null;
    if (data) {
      const spec = JobSpecSchema.parse(jobRow.spec);
      const priced = priceQuote({ spec, catalogue: data.catalogue, rules: data.rules, payments_sen: paymentsSen });
      balanceDue = priced.totals.balance_due_sen;
      // booking promotion: paid ≥ deposit required
      const paidEnough = priced.totals.amount_paid_sen >= priced.totals.deposit_required_sen;
      const { data: booking } = await db.from('bookings').select('id, status').eq('job_id', jobId).maybeSingle();
      if (booking) {
        bookingStatus = paidEnough ? 'confirmed' : (booking as { status: string }).status;
        if (paidEnough && (booking as { status: string }).status !== 'confirmed') {
          await db.from('bookings').update({ status: 'confirmed' }).eq('job_id', jobId);
        }
      }
    }

    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      type: 'payment.recorded',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { job_id: jobId, amount_sen: parsed.data.amount_sen, kind: parsed.data.kind },
    });

    return NextResponse.json(
      {
        payment,
        amount_paid_sen: paymentsSen.reduce((a, b) => a + b, 0),
        balance_due_sen: balanceDue,
        booking_status: bookingStatus,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/payments');
  }
}
