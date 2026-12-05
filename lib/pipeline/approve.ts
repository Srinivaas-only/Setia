/**
 * lib/pipeline/approve.ts — approve a quote version (TECH §7.6), shared by
 * the console route and the Telegram Approve button.
 *
 * Order: checks → reply draft → PDF → immutable approval row (the point of no
 * return; unique per version, so a double tap returns the first approval) →
 * job update → booking + allocations → events.
 *
 * Money rule: every amount comes from the immutable engine snapshot.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AIProvider } from '@/lib/ai/provider';
import { draftReply, fillReplyPlaceholders } from '@/lib/ai/reply';
import { logEvent } from '@/lib/db/events';
import { eventSource } from '@/lib/db/source-tag';
import { diffQuotes } from '@/lib/engine/diff';
import type { QuoteResult } from '@/lib/engine/types';
import { JobSpec as JobSpecSchema, type JobSpec } from '@/lib/domain/jobspec';
import { publicEnv } from '@/lib/env';
import { renderQuotePdf } from '@/lib/pdf/render';
import { paymentPlan, planLines, type PaymentStage } from './reports';
import { loadContext, paymentsFor, priceSpec, type Actor, type Channel } from './service';

export type ApproveResult =
  | {
      ok: true;
      alreadyApproved: boolean;
      jobId: string;
      version: number;
      approvalId: string;
      approvedAt: string;
      replyDraft: string;
      pdfBytes: Uint8Array | null;
      publicUrl: string | null;
      /** booking is only a hold until the deposit is recorded */
      dateOnHold?: boolean;
    }
  | { ok: false; status: number; code: string; message: string; message_ms: string; unpriced?: string[] };

const no = (status: number, code: string, message: string, message_ms: string): ApproveResult => ({ ok: false, status, code, message, message_ms });

/** 22-char base62 token (≈131 bits) per §11.1. */
function newPublicToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  return Array.from(bytes, (b) => alphabet[b % 62]).join('');
}

type VersionRow = { id: string; version: number; spec: JobSpec; snapshot: QuoteResult; job_id: string; workspace_id: string };
type JobRow = { workspace_id: string; current_version_id: string | null; approved_version_id: string | null; public_token: string | null };
type WsRow = { slug: string; name: string; brand: Record<string, unknown> | null; tone: Record<string, unknown> | null; config: Record<string, unknown> | null };

/** "14 Dec 2026" (dates are calendar days, formatted without timezone shifts). */
function humanDates(dates: string[]): string {
  const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return dates.map((d) => fmt.format(new Date(`${d}T00:00:00Z`))).join(', ') || '(date TBC)';
}

async function renderPdf(ws: WsRow, version: VersionRow, spec: JobSpec): Promise<Uint8Array> {
  const pdf = (ws.config as { pdf?: { language?: 'en' | 'ms' | 'both'; show_explanations?: boolean; terms?: string[] } } | null)?.pdf;
  const buffer = await renderQuotePdf({
    slug: ws.slug,
    jobShortId: version.job_id.slice(0, 8),
    version: version.version,
    businessName: ws.name,
    addressLine: (ws.brand as { address_line?: string } | null)?.address_line ?? '',
    dateLabel: new Date().toISOString().slice(0, 10),
    clientLabel: spec.client_label ?? 'Client',
    spec,
    result: version.snapshot,
    language: pdf?.language === 'ms' ? 'ms' : 'en',
    terms: pdf?.terms ?? [],
    showExplanations: pdf?.show_explanations ?? false,
  });
  return new Uint8Array(buffer);
}

export async function approveVersion(
  deps: { db: SupabaseClient; llm: AIProvider },
  input: { versionId: string; workspaceId: string; actor: Actor; channel: Channel; overrideWarnings?: string[] },
): Promise<ApproveResult> {
  const { db } = deps;
  const { data: v, error: vErr } = await db
    .from('quote_versions')
    .select('id, version, spec, snapshot, job_id, workspace_id')
    .eq('id', input.versionId)
    .maybeSingle();
  if (vErr) throw new Error(`version load failed: ${vErr.message}`);
  const version = v as VersionRow | null;
  if (!version || version.workspace_id !== input.workspaceId) return no(404, 'NOT_FOUND', 'Quote not found.', 'Sebut harga tidak dijumpai.');

  const { data: j, error: jErr } = await db
    .from('jobs')
    .select('workspace_id, current_version_id, approved_version_id, public_token')
    .eq('id', version.job_id)
    .maybeSingle();
  if (jErr || !j) throw new Error(`job load failed: ${jErr?.message ?? 'missing'}`);
  const job = j as JobRow;

  const { data: w, error: wErr } = await db.from('workspaces').select('slug, name, brand, tone, config, is_demo').eq('id', input.workspaceId).maybeSingle();
  if (wErr || !w) throw new Error(`workspace load failed: ${wErr?.message ?? 'missing'}`);
  const ws = w as WsRow & { is_demo: boolean };
  const spec = JobSpecSchema.parse(version.spec);
  const appUrl = publicEnv().NEXT_PUBLIC_APP_URL;

  const existing = async (): Promise<ApproveResult | null> => {
    const { data, error } = await db.from('approvals').select('id, approved_at, reply_draft, pdf_path').eq('quote_version_id', version.id).maybeSingle();
    if (error) throw new Error(`approval load failed: ${error.message}`);
    if (!data) return null;
    const a = data as { id: string; approved_at: string; reply_draft: string | null; pdf_path: string | null };
    let bytes: Uint8Array | null = null;
    if (a.pdf_path) {
      const dl = await db.storage.from('quotes').download(a.pdf_path);
      if (!dl.error && dl.data) bytes = new Uint8Array(await dl.data.arrayBuffer());
    }
    bytes ??= await renderPdf(ws, version, spec).catch(() => null);
    const { data: fresh } = await db.from('jobs').select('public_token').eq('id', version.job_id).maybeSingle();
    const token = (fresh as { public_token: string | null } | null)?.public_token ?? job.public_token;
    return {
      ok: true,
      alreadyApproved: true,
      jobId: version.job_id,
      version: version.version,
      approvalId: a.id,
      approvedAt: a.approved_at,
      replyDraft: a.reply_draft ?? '',
      pdfBytes: bytes,
      publicUrl: token ? `${appUrl}/q/${token}` : null,
    };
  };

  const prior = await existing();
  if (prior) return prior;

  if (version.id !== job.current_version_id) return no(409, 'STALE_VERSION', 'A newer draft exists — review it.', 'Draf lebih baru wujud — semak semula.');
  const { data: openQ, error: qErr } = await db.from('questions').select('id').eq('job_id', version.job_id).eq('status', 'open').maybeSingle();
  if (qErr) throw new Error(`question load failed: ${qErr.message}`);
  if (openQ) return no(409, 'OPEN_QUESTION', 'Answer the open question first.', 'Jawab soalan terbuka dahulu.');
  if (!version.snapshot.can_approve) {
    return {
      ok: false,
      status: 422,
      code: 'NOT_APPROVABLE',
      message: 'Quote has unpriced lines.',
      message_ms: 'Sebut harga ada baris tanpa harga.',
      unpriced: version.snapshot.unpriced.map((u) => u.spec_line_id),
    };
  }

  const token = job.public_token ?? newPublicToken();
  const publicUrl = `${appUrl}/q/${token}`;
  const source = eventSource({ isSandbox: false, isDemoWorkspace: Boolean(ws.is_demo), actorIsTeam: input.actor.isTeam, revoiced: false });

  let diffSummary = '';
  if (job.approved_version_id) {
    const { data: prev } = await db.from('quote_versions').select('snapshot').eq('id', job.approved_version_id).maybeSingle();
    if (prev) diffSummary = diffQuotes((prev as { snapshot: QuoteResult }).snapshot, version.snapshot).summary;
  }

  // the client reply names what they get, not the internal costing (meals, crew)
  const gear = version.snapshot.gear_list.map((g) => g.name);
  const items = (gear.length ? gear : version.snapshot.lines.filter((l) => l.kind === 'item').map((l) => l.name)).join(', ');
  const tone = (ws.tone ?? {}) as { sample_replies?: string[]; sign_off?: string; default_language?: 'ms' | 'en' | 'mixed' };
  const reply = await draftReply(
    {
      workspace_name: ws.name,
      owner_role_label: 'the owner',
      reply_language: tone.default_language ?? spec.language,
      kind: job.approved_version_id ? 'revised_quote' : 'new_quote',
      tone_samples: tone.sample_replies ?? [],
      sign_off: tone.sign_off ?? '',
      job_title: spec.title,
      items_plain: items,
      assumptions: spec.assumptions,
      diff_summary: diffSummary,
    },
    deps.llm,
  );
  const t = version.snapshot.totals;
  const config = (ws.config ?? {}) as { payment_schedule?: PaymentStage[]; lock_date_on?: string };
  const plan = planLines(paymentPlan(t.total_sen, t.deposit_required_sen, config.payment_schedule));
  const filled = fillReplyPlaceholders(reply.draft, {
    total_sen: t.total_sen,
    deposit_sen: t.deposit_required_sen,
    balance_sen: t.balance_due_sen,
    version: version.version,
    event_date_human: humanDates(spec.show_dates),
    quote_link: publicUrl,
    items_plain: items,
  });
  const replyDraft = plan.length ? `${filled}\n\nPayment plan:\n${plan.join('\n')}` : filled;

  // PDF failure never blocks approval; it re-renders on demand
  let pdfBytes: Uint8Array | null = null;
  let pdfPath: string | null = null;
  try {
    pdfBytes = await renderPdf(ws, version, spec);
    const path = `quotes/${input.workspaceId}/${version.job_id}/v${version.version}.pdf`;
    const up = await db.storage.from('quotes').upload(path, pdfBytes, { contentType: 'application/pdf', upsert: true });
    if (up.error) console.error(JSON.stringify({ level: 'error', msg: 'pdf_upload_failed', detail: up.error.message }));
    else pdfPath = path;
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'pdf_render_failed', detail: (err as Error).message }));
  }

  const approvedAt = new Date().toISOString();
  const { data: ins, error: insErr } = await db
    .from('approvals')
    .insert({
      workspace_id: input.workspaceId,
      job_id: version.job_id,
      quote_version_id: version.id,
      approved_by: input.actor.userId,
      channel: input.channel,
      approved_at: approvedAt,
      warnings_overridden: input.overrideWarnings ?? [],
      reply_draft: replyDraft,
      pdf_path: pdfPath,
    })
    .select('id')
    .single();
  if (insErr) {
    if ((insErr as { code?: string }).code === '23505') {
      const raced = await existing();
      if (raced) return raced;
    }
    throw new Error(`approval insert failed: ${insErr.message}`);
  }

  const { error: upErr } = await db
    .from('jobs')
    .update({ approved_version_id: version.id, current_version_id: version.id, status: 'approved', public_token: token })
    .eq('id', version.job_id);
  if (upErr) throw new Error(`job update failed: ${upErr.message}`);

  let dateOnHold = false;
  if (config.lock_date_on === 'deposit') {
    const paid = (await paymentsFor(db, version.job_id)).reduce((n, p) => n + p, 0);
    // once a deposit has locked the date, a later change order never unlocks it
    const { data: locked } = await db.from('bookings').select('id').eq('job_id', version.job_id).eq('status', 'confirmed').limit(1);
    dateOnHold = paid < t.deposit_required_sen && (locked ?? []).length === 0;
  }
  await reserveCapacity(db, input, version, spec, source, dateOnHold ? 'tentative' : 'confirmed');

  const base = { workspaceId: input.workspaceId, source, actorId: input.actor.userId, jobId: version.job_id, versionId: version.id, payload: { version: version.version } };
  await logEvent(db, { ...base, type: 'approval.granted' });
  await logEvent(db, { ...base, type: 'reply.drafted' });
  await logEvent(db, { ...base, type: pdfPath ? 'pdf.generated' : 'pdf.failed' });

  return {
    ok: true,
    alreadyApproved: false,
    jobId: version.job_id,
    version: version.version,
    approvalId: (ins as { id: string }).id,
    approvedAt,
    replyDraft,
    pdfBytes,
    publicUrl,
    dateOnHold,
  };
}

/** One live booking per job; allocations mirror the approved gear demand per date (§5.5). */
async function reserveCapacity(
  db: SupabaseClient,
  input: { workspaceId: string; actor: Actor },
  version: VersionRow,
  spec: JobSpec,
  source: string,
  status: 'tentative' | 'confirmed',
): Promise<void> {
  const dates = [...spec.show_dates, ...spec.rehearsal_dates].sort();
  if (dates.length === 0) return;
  const capacity =
    version.snapshot.capacity ??
    priceSpec(spec, (await loadContext(db, input.workspaceId, input.actor, { excludeJobId: version.job_id })).ctx, []).capacity;

  const fields = { label: spec.title || 'Job', start_date: dates[0]!, end_date: dates[dates.length - 1]!, status, source };
  const { data: current, error } = await db.from('bookings').select('id').eq('job_id', version.job_id).neq('status', 'released').maybeSingle();
  if (error) throw new Error(`booking load failed: ${error.message}`);
  let bookingId = (current as { id: string } | null)?.id;
  if (bookingId) {
    const up = await db.from('bookings').update(fields).eq('id', bookingId);
    if (up.error) throw new Error(`booking update failed: ${up.error.message}`);
  } else {
    const ins = await db.from('bookings').insert({ workspace_id: input.workspaceId, job_id: version.job_id, ...fields }).select('id').single();
    if (ins.error) throw new Error(`booking insert failed: ${ins.error.message}`);
    bookingId = (ins.data as { id: string }).id;
  }

  const del = await db.from('allocations').delete().eq('booking_id', bookingId);
  if (del.error) throw new Error(`allocations clear failed: ${del.error.message}`);
  const { data: inv, error: invErr } = await db.from('inventory_items').select('id, code').eq('workspace_id', input.workspaceId);
  if (invErr) throw new Error(`inventory load failed: ${invErr.message}`);
  const idByCode = new Map(((inv ?? []) as { id: string; code: string }[]).map((r) => [r.code, r.id]));
  const rows = (capacity?.rows ?? [])
    .filter((r) => r.needed > 0 && idByCode.has(r.inventory_code))
    .map((r) => ({
      workspace_id: input.workspaceId,
      booking_id: bookingId,
      inventory_item_id: idByCode.get(r.inventory_code)!,
      quantity: r.needed,
      start_date: r.date,
      end_date: r.date,
    }));
  if (rows.length > 0) {
    const ins = await db.from('allocations').insert(rows);
    if (ins.error) throw new Error(`allocations insert failed: ${ins.error.message}`);
  }
}
