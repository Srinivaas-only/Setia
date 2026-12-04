/**
 * app/q/[token]/page.tsx — public branded quote page (TECH §8.9, B76).
 * Server component; secret-key client lookup by token; shows the LATEST
 * APPROVED version (or ?v=N superseded view with banner). Branded header
 * (workspace colour), event summary, grouped line items with collapsed
 * "How this is priced" explanations, totals, assumptions, terms,
 * "Payment details will be sent separately.", version label, Accept
 * button (client), Download PDF (server-rendered stream route). States:
 * active / accepted / superseded / not_found (generic 404). noindex.
 * quote.viewed logged once per IP-hash per day.
 *
 * token 'demo-preview' + ?s={state_token} renders a SANDBOX state token
 * (noindex demo; nothing persisted — no viewed event, no acceptance).
 */

import { notFound } from 'next/navigation';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { ArrowRight, Download } from 'lucide-react';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';
import { decodeSandboxState, type SandboxState } from '@/lib/pipeline/sandbox';
import { getDict } from '@/lib/i18n';
import { formatRM } from '@/lib/engine/money';
import { AcceptButton } from '@/components/quote/AcceptButton';
import { TotalsBlock } from '@/components/quote/TotalsBlock';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { QuoteResult } from '@/lib/engine/types';

export const dynamic = 'force-dynamic';

export const metadata = {
  robots: { index: false, follow: false },
};

type QuoteView = {
  brand: { businessName: string; addressLine: string; primaryHex: string; footerNote: string; showPoweredBy: boolean };
  spec: JobSpec;
  result: QuoteResult;
  version: number;
  approvedLabel: string; // "4 Dec 2026"
  acceptedAt: string | null;
  superseded: boolean;
  token: string;
  versionId: string | null; // null → demo-preview (no PDF route)
  demo: boolean;
};

async function loadByToken(token: string, viewVersion: number | null): Promise<QuoteView | null> {
  const db = getAdminClient();
  const { data: job } = await db
    .from('jobs')
    .select('id, workspace_id, spec, approved_version_id, title')
    .eq('public_token', token)
    .maybeSingle();
  if (!job) return null;
  const jobRow = job as { id: string; workspace_id: string; spec: JobSpec; approved_version_id: string | null; title: string };

  const { data: ws } = await db
    .from('workspaces')
    .select('name, brand, tone, config')
    .eq('id', jobRow.workspace_id)
    .maybeSingle();
  const wsRow = ws as {
    name: string;
    brand: Record<string, unknown>;
    tone: Record<string, unknown>;
    config: Record<string, unknown>;
  } | null;
  if (!wsRow) return null;

  // latest approved version (or the ?v=N superseded view)
  const { data: versions } = await db
    .from('quote_versions')
    .select('id, version, spec, snapshot, created_at')
    .eq('job_id', jobRow.id)
    .order('version', { ascending: false })
    .limit(20);
  const all = (versions ?? []) as { id: string; version: number; spec: JobSpec; snapshot: QuoteResult; created_at: string }[];
  const latestApproved = all.find((v) => v.id === jobRow.approved_version_id) ?? null;
  const shown = viewVersion !== null ? all.find((v) => v.version === viewVersion) ?? null : latestApproved;
  if (!shown) return null;

  const { data: acceptance } = await db
    .from('quote_acceptances')
    .select('accepted_at')
    .eq('quote_version_id', shown.id)
    .maybeSingle();

  const brand = wsRow.brand as {
    logo_path?: string;
    primary_hex?: string;
    address_line?: string;
    footer_note?: string;
    show_powered_by?: boolean;
  };

  // quote.viewed — once per IP-hash per day (latest approved view only)
  if (shown.id === jobRow.approved_version_id) {
    const h = await headers();
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? h.get('x-real-ip') ?? 'unknown';
    const ipHash = createHash('sha256').update(`${ip}${serverEnv().IP_HASH_SALT}`).digest('hex');
    const day = new Date().toISOString().slice(0, 10);
    const key = `qview:${shown.id}:${ipHash}:${day}`;
    const { data: seen } = await db.from('rate_limits').select('key').eq('key', key).maybeSingle();
    if (!seen) {
      await db.from('rate_limits').insert({ key, window_start: new Date().toISOString(), count: 1 });
      await db.from('events').insert({
        workspace_id: jobRow.workspace_id,
        job_id: jobRow.id,
        type: 'quote.viewed',
        source: 'real_user',
        payload: { job_id: jobRow.id, version: shown.version },
      });
    }
  }

  return {
    brand: {
      businessName: wsRow.name,
      addressLine: brand.address_line ?? '',
      primaryHex: brand.primary_hex ?? '#0F172A',
      footerNote: brand.footer_note ?? '',
      showPoweredBy: brand.show_powered_by === true,
    },
    spec: shown.spec,
    result: shown.snapshot,
    version: shown.version,
    approvedLabel: new Date(shown.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' }),
    acceptedAt: (acceptance as { accepted_at: string } | null)?.accepted_at ?? null,
    superseded: viewVersion !== null && shown.id !== jobRow.approved_version_id,
    token,
    versionId: shown.id,
    demo: false,
  };
}

/** Sandbox demo-preview: render straight from the state token, no DB. */
async function loadDemoPreview(stateToken: string): Promise<QuoteView | null> {
  const decoded = decodeSandboxState(stateToken, serverEnv().SANDBOX_SECRET);
  if (!decoded.ok) return null;
  const state: SandboxState = decoded.state;
  const last = state.versions[state.versions.length - 1];
  if (!last || !last.snapshot) return null;
  const { demoAVWorkspace, demoDapurWorkspace } = await import('@/scripts/seed-data');
  const ws = state.company === demoDapurWorkspace.slug ? demoDapurWorkspace : demoAVWorkspace;
  const brand = ws.brand as { address_line?: string; primary_hex?: string; footer_note?: string; show_powered_by?: boolean };
  return {
    brand: {
      businessName: ws.name,
      addressLine: brand.address_line ?? '',
      primaryHex: brand.primary_hex ?? '#0F172A',
      footerNote: brand.footer_note ?? '',
      showPoweredBy: true, // demo shows the Setia attribution
    },
    spec: state.spec,
    result: last.snapshot,
    version: last.version,
    approvedLabel: new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' }),
    acceptedAt: null,
    superseded: false,
    token: 'demo-preview',
    versionId: null,
    demo: true,
  };
}

export default async function QuotePage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ v?: string; s?: string }>;
}): Promise<React.ReactElement> {
  const { token } = await params;
  const sp = await searchParams;
  const t = await getDict();
  const q = t.quotePage;

  let view: QuoteView | null = null;
  if (token === 'demo-preview') {
    view = sp.s ? await loadDemoPreview(sp.s) : null;
  } else {
    const viewVersion = sp.v ? Number(sp.v) || null : null;
    view = await loadByToken(token, viewVersion);
  }
  if (!view) notFound();

  const { spec, result, version } = view;

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 md:px-8">
      {/* branded header */}
      <header className="mb-6 border-b-2 pb-4" style={{ borderColor: view.brand.primaryHex }}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{view.brand.businessName}</h1>
            {view.brand.addressLine ? <p className="text-xs text-slate-500">{view.brand.addressLine}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold tracking-wide" style={{ color: view.brand.primaryHex }}>{q.quotation}</p>
            <p className="text-xs text-slate-500">
              Quotation v{version} · {view.approvedLabel}
            </p>
          </div>
        </div>
      </header>

      {/* demo note */}
      {view.demo ? (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">{q.demoNote}</div>
      ) : null}

      {/* superseded banner */}
      {view.superseded ? (
        <a
          href={`/q/${view.token}`}
          className="mb-4 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {q.superseded} <ArrowRight className="h-4 w-4" aria-hidden /> {q.viewLatest}
        </a>
      ) : null}

      {/* event summary */}
      <section className="mb-6 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        <div><p className="text-xs text-slate-500">{q.eventSummary}</p><p className="font-medium">{spec.title}</p></div>
        <div><p className="text-xs text-slate-500">{q.dates}</p><p className="font-medium tabular-nums">{spec.show_dates.join(', ') || '—'}</p></div>
        <div><p className="text-xs text-slate-500">{q.venue}</p><p className="font-medium">{spec.venue?.label ?? '—'}</p></div>
        <div><p className="text-xs text-slate-500">{q.pax}</p><p className="font-medium tabular-nums">{spec.pax ?? '—'}</p></div>
      </section>

      {/* line items, explanations collapsed */}
      <section className="mb-6">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[320px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={line.key} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{line.name}</p>
                    <details className="mt-0.5">
                      <summary className="cursor-pointer text-xs text-slate-400">{q.howPriced}</summary>
                      <p className="mt-1 text-xs text-slate-500">{line.explanation}</p>
                    </details>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {line.quantity}
                    {line.days !== null && line.days > 1 ? ` × ${line.days}d` : ''}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900">{formatRM(line.amount_sen)}</td>
                </tr>
              ))}
              {result.unpriced.map((u) => (
                <tr key={`u-${u.spec_line_id}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-500">{u.free_text}</td>
                  <td className="px-3 py-2 text-right text-xs text-red-600">—</td>
                  <td className="px-3 py-2 text-right text-xs text-red-600">—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* totals */}
      <section className="mb-6">
        <TotalsBlock
          totals={result.totals}
          strings={{
            subtotal: 'Subtotal',
            discount: 'Discounts',
            total: 'Total',
            deposit: 'Deposit required',
            paid: 'Paid',
            balanceDue: q.balanceDue,
          }}
        />
      </section>

      {/* assumptions + terms */}
      {spec.assumptions.length > 0 ? (
        <section className="mb-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-700">{q.assumptions}</h2>
          <ul className="list-disc pl-5 text-sm text-slate-600">
            {spec.assumptions.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </section>
      ) : null}
      <section className="mb-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-700">{q.terms}</h2>
        <ul className="list-disc pl-5 text-sm text-slate-600">
          <li>{q.paymentSeparately}</li>
          <li>{view.brand.footerNote}</li>
        </ul>
      </section>

      {/* accept + pdf */}
      <section className="mb-6 space-y-2">
        <AcceptButton token={view.token} version={version} acceptedAt={view.acceptedAt} strings={{ accept: q.accept, accepting: q.accepting, acceptedOn: q.acceptedOn }} />
        {view.versionId ? (
          <a
            href={`/api/quotes/${view.versionId}/pdf`}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-4 w-4" aria-hidden /> {q.download}
          </a>
        ) : null}
      </section>

      {view.brand.showPoweredBy ? (
        <footer className="border-t border-slate-200 pt-3 text-center text-xs text-slate-400">{q.poweredBy}</footer>
      ) : null}
    </main>
  );
}
