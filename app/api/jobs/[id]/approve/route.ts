/**
 * POST /api/jobs/:id/approve — TECH §7.6, B40.
 * Body { quote_version_id, override_warnings? }. Checks: version belongs to
 * job and is current (409 STALE_VERSION); no open question (409
 * OPEN_QUESTION); snapshot.can_approve (422 NOT_APPROVABLE with unpriced[]).
 * Effects in order: reply draft (6.7, fallback on failure) → PDF upload
 * (quotes/{ws}/{job}/v{n}.pdf; failure → pdf_path null + event pdf.failed) →
 * approvals insert (immutable, unique per version — double tap returns the
 * existing approval) → job update (approved_version_id, status, public_token) →
 * booking + allocations upsert → events.
 * → 200 { approval_id, approved_at, reply_draft, pdf_url, public_url }.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { draftReply, fillReplyPlaceholders, type ReplyFillValues } from '@/lib/ai/reply';
import { getLLM } from '@/lib/ai/provider';
import { renderQuotePdf } from '@/lib/pdf/render';
import type { QuoteResult, JobSpec } from '@/lib/engine/types';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';
import { publicEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({
  quote_version_id: z.string().uuid(),
  override_warnings: z.array(z.string().max(80)).max(10).optional(),
});

/** 22-char base62 token (≈131 bits) per §11.1. */
function newPublicToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  return Array.from(bytes, (b) => alphabet[b % 62]).join('');
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: jobId } = await ctx.params;
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    const db = getAdminClient();
    const { data: job } = await db.from('jobs').select('*').eq('id', jobId).maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'Job not found.', 'Kerja tidak dijumpai.');
    const jobRow = job as {
      workspace_id: string;
      spec: JobSpec;
      current_version_id: string | null;
      approved_version_id: string | null;
      public_token: string | null;
      status: string;
    };
    const membership = await assertMember(jobRow.workspace_id);

    // version checks
    if (parsed.data.quote_version_id !== jobRow.current_version_id) {
      return errorResponse(409, 'STALE_VERSION', 'A newer draft exists — review it.', 'Draf lebih baru wujud — semak semula.');
    }
    const { data: openQ } = await db.from('questions').select('id').eq('job_id', jobId).eq('status', 'open').maybeSingle();
    if (openQ) {
      return errorResponse(409, 'OPEN_QUESTION', 'Answer the open question first.', 'Jawab soalan terbuka dahulu.');
    }

    const { data: version } = await db
      .from('quote_versions')
      .select('id, version, spec, snapshot, job_id')
      .eq('id', parsed.data.quote_version_id)
      .maybeSingle();
    if (!version || (version as { job_id: string }).job_id !== jobId) {
      return errorResponse(404, 'NOT_FOUND', 'Version not found for this job.');
    }
    const versionRow = version as { id: string; version: number; spec: JobSpec; snapshot: QuoteResult; job_id: string };

    if (!versionRow.snapshot.can_approve) {
      return NextResponse.json(
        {
          error: {
            code: 'NOT_APPROVABLE',
            message: 'Quote has unpriced lines.',
            message_ms: 'Sebut harga ada baris tanpa harga.',
            unpriced: versionRow.snapshot.unpriced.map((u) => u.spec_line_id),
          },
        },
        { status: 422, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // double-tap: an approval already exists for this version → return it
    const { data: existingApproval } = await db
      .from('approvals')
      .select('id, approved_at, reply_draft')
      .eq('quote_version_id', versionRow.id)
      .maybeSingle();
    if (existingApproval) {
      const ea = existingApproval as { id: string; approved_at: string; reply_draft: string | null };
      return NextResponse.json(
        {
          approval_id: ea.id,
          approved_at: ea.approved_at,
          reply_draft: ea.reply_draft ?? '',
          pdf_url: `/api/quotes/${versionRow.id}/pdf`,
          public_url: jobRow.public_token ? `${publicEnv().NEXT_PUBLIC_APP_URL}/q/${jobRow.public_token}` : null,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // workspace context for the reply + PDF
    const { data: ws } = await db.from('workspaces').select('slug, name, brand, tone, config').eq('id', jobRow.workspace_id).maybeSingle();
    const wsRow = (ws ?? {}) as {
      slug: string; name: string;
      brand: Record<string, unknown>;
      tone: Record<string, unknown>;
      config: Record<string, unknown>;
    };
    const pdfConfig = (wsRow.config as { pdf?: { language?: 'en' | 'ms'; show_explanations?: boolean; terms?: string[] } }).pdf;

    const spec = JobSpecSchema.parse(versionRow.spec);

    // 1. Reply draft (§6.7; fallback template on failure)
    const itemsPlain = versionRow.snapshot.lines.map((l) => l.name).join(', ');
    const toneSamples = (wsRow.tone as { sample_replies?: string[] }).sample_replies ?? [];
    const signOff = (wsRow.tone as { sign_off?: string }).sign_off ?? '';
    const replyLang = ((wsRow.tone as { default_language?: 'ms' | 'en' | 'mixed' }).default_language ?? 'mixed') as 'ms' | 'en' | 'mixed';
    const replyRes = await draftReply(
      {
        workspace_name: wsRow.name,
        owner_role_label: 'the owner',
        reply_language: replyLang,
        kind: jobRow.approved_version_id ? 'revised_quote' : 'new_quote',
        tone_samples: toneSamples,
        sign_off: signOff,
        job_title: spec.title,
        items_plain: itemsPlain,
        assumptions: spec.assumptions,
        diff_summary: '',
      },
      getLLM(),
    );
    const t = versionRow.snapshot.totals;
    const fillValues: ReplyFillValues = {
      total_sen: t.total_sen,
      deposit_sen: t.deposit_required_sen,
      balance_sen: t.balance_due_sen,
      version: versionRow.version,
      event_date_human: spec.show_dates[0] ?? '(date TBC)',
      quote_link: jobRow.public_token ? `${publicEnv().NEXT_PUBLIC_APP_URL}/q/${jobRow.public_token}` : '(link after approval)',
      items_plain: itemsPlain,
    };
    const replyDraft = fillReplyPlaceholders(replyRes.draft, fillValues);

    // 2. PDF render + upload (failure → pdf_path null, event pdf.failed; on-demand later)
    let pdfPath: string | null = null;
    let pdfError: string | null = null;
    try {
      const pdfBuffer = await renderQuotePdf({
        slug: wsRow.slug,
        jobShortId: jobId.slice(0, 8),
        version: versionRow.version,
        businessName: wsRow.name,
        addressLine: (wsRow.brand as { address_line?: string }).address_line ?? '',
        dateLabel: new Date().toISOString().slice(0, 10),
        clientLabel: 'Client A',
        spec,
        result: versionRow.snapshot,
        language: pdfConfig?.language ?? 'en',
        terms: pdfConfig?.terms ?? [],
        showExplanations: pdfConfig?.show_explanations ?? false,
      });
      pdfPath = `quotes/${jobRow.workspace_id}/${jobId}/v${versionRow.version}.pdf`;
      const { error: upErr } = await getAdminClient()
        .storage.from('quotes')
        .upload(pdfPath, new Uint8Array(pdfBuffer), { contentType: 'application/pdf', upsert: true });
      if (upErr) {
        pdfPath = null;
        pdfError = upErr.message;
      }
    } catch (err) {
      pdfPath = null;
      pdfError = (err as Error).message;
    }
    if (!pdfPath) {
      await db.from('events').insert({
        workspace_id: jobRow.workspace_id,
        type: 'pdf.failed',
        source: membership.is_team ? 'team_test' : 'real_user',
        payload: { job_id: jobId, version: versionRow.version, error: pdfError?.slice(0, 120) },
      });
    }

    // 3. approvals insert (immutable — unique per version)
    const approvedAt = new Date().toISOString();
    const { data: approval } = await db
      .from('approvals')
      .insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobId,
        quote_version_id: versionRow.id,
        reply_draft: replyDraft,
        pdf_path: pdfPath,
        override_warnings: parsed.data.override_warnings ?? [],
        approved_at: approvedAt,
        approved_by: null,
      })
      .select('id')
      .single();

    // 4. job update + public token
    const publicToken = jobRow.public_token ?? newPublicToken();
    await db
      .from('jobs')
      .update({ approved_version_id: versionRow.id, current_version_id: versionRow.id, status: 'approved', public_token: publicToken })
      .eq('id', jobId);

    // 5. booking + allocations upsert (§5.5 persisting)
    await db.from('bookings').upsert(
      { workspace_id: jobRow.workspace_id, job_id: jobId, label: spec.title, start_date: spec.show_dates[0] ?? '1970-01-01', end_date: spec.show_dates[spec.show_dates.length - 1] ?? '1970-01-01', status: 'confirmed' },
      { onConflict: 'job_id' },
    );
    const { data: booking } = await db.from('bookings').select('id').eq('job_id', jobId).maybeSingle();
    if (booking) {
      await db.from('allocations').delete().eq('booking_id', (booking as { id: string }).id);
      const { data: invRows } = await db.from('inventory_items').select('id, code').eq('workspace_id', jobRow.workspace_id);
      const invByCode = new Map(((invRows ?? []) as { id: string; code: string }[]).map((r) => [r.code, r.id]));
      const allocs = (versionRow.snapshot.capacity?.rows ?? [])
        .filter((r) => invByCode.has(r.inventory_code) && r.needed > 0)
        .map((r) => ({
          workspace_id: jobRow.workspace_id,
          booking_id: (booking as { id: string }).id,
          inventory_item_id: invByCode.get(r.inventory_code)!,
          quantity: r.needed,
          start_date: spec.show_dates[0] ?? '1970-01-01',
          end_date: spec.show_dates[spec.show_dates.length - 1] ?? '1970-01-01',
        }));
      if (allocs.length > 0) await db.from('allocations').insert(allocs);
    }

    // 6. events
    await db.from('events').insert([
      { workspace_id: jobRow.workspace_id, type: 'approval.granted', source: membership.is_team ? 'team_test' : 'real_user', payload: { job_id: jobId, version: versionRow.version } },
      { workspace_id: jobRow.workspace_id, type: 'reply.drafted', source: membership.is_team ? 'team_test' : 'real_user', payload: { job_id: jobId, version: versionRow.version } },
      ...(pdfPath ? [{ workspace_id: jobRow.workspace_id, type: 'pdf.generated', source: membership.is_team ? 'team_test' : 'real_user', payload: { job_id: jobId, version: versionRow.version } }] : []),
    ]);

    return NextResponse.json(
      {
        approval_id: (approval as { id: string } | null)?.id ?? null,
        approved_at: approvedAt,
        reply_draft: replyDraft,
        pdf_url: pdfPath ? `/api/quotes/${versionRow.id}/pdf` : null,
        public_url: `${publicEnv().NEXT_PUBLIC_APP_URL}/q/${publicToken}`,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/jobs/:id/approve');
  }
}
