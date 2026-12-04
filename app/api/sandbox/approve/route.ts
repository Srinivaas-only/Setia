/**
 * POST /api/sandbox/approve — TECH §7.9, B61. Public, stateless.
 * Body { session_token, state_token } → { reply_draft, pdf_base64,
 * quote_page_preview_url: "/q/demo-preview?s={state_token}" }.
 * Re-uses the B40 approve building blocks (draftReply + fillReplyPlaceholders
 * + renderQuotePdf) but NOTHING is persisted: no approvals row, no Storage
 * upload (the PDF lives only in this response), no bookings. One
 * judge_sandbox event. The preview URL renders from state on /q (B76,
 * noindex). Spec acceptance: s1 → answer → approve returns PDF with
 * RM47,900.00 and no Storage object written.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';
import { verifySessionToken, decodeSandboxState, type SandboxState } from '@/lib/pipeline/sandbox';
import { sandboxApproveProps, sandboxEventPayload } from '@/lib/pipeline/sandbox-run';
import { draftReply, fillReplyPlaceholders, type ReplyFillValues } from '@/lib/ai/reply';
import { mockProvider } from '@/lib/ai/mock';
import { renderQuotePdf } from '@/lib/pdf/render';
import { formatRM } from '@/lib/engine/money';
import { demoAVWorkspace, demoDapurWorkspace } from '@/scripts/seed-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({
  session_token: z.string().min(10),
  state_token: z.string().min(10),
});

export async function POST(request: Request): Promise<NextResponse> {
  const t0 = Date.now();
  let sid = '';
  try {
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }
    const body = parsed.data;

    const session = verifySessionToken(body.session_token, Date.now(), serverEnv().SANDBOX_SECRET);
    if (!session.ok) {
      return errorResponse(401, 'BAD_SESSION', 'Session expired — reload the page.', 'Sesi tamat — muat semula halaman.');
    }
    sid = session.sid;

    const decoded = decodeSandboxState(body.state_token, serverEnv().SANDBOX_SECRET);
    if (!decoded.ok) {
      return errorResponse(403, 'BAD_STATE', 'Session state invalid — restart the demo.', 'Keadaan sesi tidak sah — mula semula demo.');
    }
    const state: SandboxState = decoded.state;

    if (state.open_question) {
      return errorResponse(409, 'OPEN_QUESTION', 'Answer the open question first.', 'Jawab soalan terbuka dahulu.');
    }

    const props = sandboxApproveProps(state);
    if (!props || !props.result.can_approve) {
      return errorResponse(422, 'NOT_APPROVABLE', 'Quote has unpriced lines.', 'Sebut harga ada baris tanpa harga.');
    }

    const ws = state.company === demoDapurWorkspace.slug ? demoDapurWorkspace : demoAVWorkspace;

    // 1. Reply draft — mock provider (samples make ZERO ILMU calls);
    //    numbers injected by code from engine output (§6.7)
    const itemsPlain = props.result.lines.map((l) => l.name).join(', ');
    const tone = ws.tone as { default_language?: 'ms' | 'en' | 'mixed'; sign_off?: string; sample_replies?: string[] };
    const replyLang = (tone.default_language ?? 'mixed') as 'ms' | 'en' | 'mixed';
    const replyRes = await draftReply(
      {
        workspace_name: ws.name,
        owner_role_label: 'the owner',
        reply_language: replyLang,
        kind: 'new_quote',
        tone_samples: tone.sample_replies ?? [],
        sign_off: tone.sign_off ?? '',
        job_title: props.spec.title,
        items_plain: itemsPlain,
        assumptions: props.spec.assumptions,
        diff_summary: '',
      },
      mockProvider,
    );
    const t = props.result.totals;
    const fillValues: ReplyFillValues = {
      total_sen: t.total_sen,
      deposit_sen: t.deposit_required_sen,
      balance_sen: t.balance_due_sen,
      version: props.version,
      event_date_human: props.spec.show_dates[0] ?? '(date TBC)',
      quote_link: '(link after approval)', // sandbox: no real public link exists
      items_plain: itemsPlain,
    };
    const replyDraft = fillReplyPlaceholders(replyRes.draft, fillValues);

    // 2. PDF — rendered in memory ONLY (no Storage upload, B61 acceptance)
    const pdfConfig = (ws.config as { pdf?: { language?: 'en' | 'ms'; show_explanations?: boolean; terms?: string[] } }).pdf;
    const brand = ws.brand as { address_line?: string; accent_hex?: string };
    const pdfBuffer = await renderQuotePdf({
      slug: ws.slug,
      jobShortId: props.jobShortId,
      version: props.version,
      businessName: ws.name,
      addressLine: brand.address_line ?? '',
      ...(brand.accent_hex ? { accentHex: brand.accent_hex } : {}),
      dateLabel: new Date().toISOString().slice(0, 10),
      clientLabel: props.spec.client_label ?? 'Client A',
      spec: props.spec,
      result: props.result,
      language: pdfConfig?.language ?? 'en',
      terms: [...(pdfConfig?.terms ?? []), 'Demo data — prices are illustrative.'],
      showExplanations: pdfConfig?.show_explanations ?? false,
    });
    const pdfBase64 = Buffer.from(pdfBuffer).toString('base64');

    // 3. one judge_sandbox event (payload: no transcript)
    const db = getAdminClient();
    const wsId = state.company === demoDapurWorkspace.slug ? serverEnv().DEMO_DAPUR_WORKSPACE_ID : serverEnv().DEMO_AV_WORKSPACE_ID;
    if (wsId) {
      await db.from('events').insert({
        workspace_id: wsId,
        job_id: null,
        type: 'sandbox.approve',
        source: 'judge_sandbox',
        payload: sandboxEventPayload(sid, 'approve', null, Date.now() - t0),
      });
    }

    return NextResponse.json(
      {
        reply_draft: replyDraft,
        pdf_base64: pdfBase64,
        quote_page_preview_url: `/q/demo-preview?s=${body.state_token}`,
        total_rm: formatRM(t.total_sen), // convenience for the "Demo data" UI
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/sandbox/approve');
  }
}
