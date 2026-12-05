/**
 * app/console/jobs/[id]/page.tsx — Job detail (TECH §8.3, B47).
 * Server component: loads the job, versions, open question, payments and
 * approval (admin client after assertMember), renders JobHeader, tabs
 * (Quote default; Brain/Diff/Audit/Gear shells filled by later tasks),
 * QuoteTable + TotalsBlock and the ActionRail. Mobile-first; the rail sits
 * below the tabs at 360 px.
 */

import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { getDict } from '@/lib/i18n';
import { getAdminClient } from '@/lib/db/admin';
import { assertMember } from '@/lib/db/auth';
import { JobHeader } from '@/components/console/JobHeader';
import { ActionRail } from '@/components/console/ActionRail';
import { QuoteTable } from '@/components/quote/QuoteTable';
import { TotalsBlock } from '@/components/quote/TotalsBlock';
import { BrainTab } from '@/components/brain/BrainTab';
import type { BrainView } from '@/components/brain/BrainView';
import { DiffView } from '@/components/diff/DiffView';
import { CapacityCard } from '@/components/console/CapacityCard';
import { diffQuotes, type QuoteDiff } from '@/lib/engine/diff';
import type { QuoteResult, Tier, JobSpec } from '@/lib/engine/types';
import { publicEnv } from '@/lib/env';
import { AuditTimeline } from '@/components/console/AuditTimeline';
import { listJobEvents, jobAuditTimeline } from '@/lib/db/queries/audit';

export const dynamic = 'force-dynamic';

type VersionRow = {
  id: string;
  version: number;
  spec: JobSpec;
  snapshot: QuoteResult | null;
  created_at: string;
};

type QuestionRow = {
  id: string;
  prompt: string;
  options: { id: string; label: string; ops: unknown[] }[] | null;
};

type PaymentRow = { amount_sen: number; kind: string; received_on: string };

type ApprovalRow = { reply_draft: string | null; quote_version_id: string };

type RunEventRow = { seq: number; type: string; payload: Record<string, unknown> };

async function loadBrainReplay(jobId: string, versionRow: VersionRow): Promise<Parameters<typeof BrainView>[0]['events']> {
  // replay: pipeline_run_events of the run that produced this version.
  // quote_versions.inbound_message_id links via pipeline_runs; fall back to
  // the job's most recent done run for the version's timeframe.
  const db = getAdminClient();
  const { data: runs } = await db
    .from('pipeline_runs')
    .select('id, status, created_at')
    .eq('job_id', jobId)
    .order('created_at', { ascending: false })
    .limit(10);
  const runList = (runs ?? []) as { id: string; status: string; created_at: string }[];
  for (const run of runList) {
    const { data: evRows } = await db
      .from('pipeline_run_events')
      .select('seq, type, payload')
      .eq('run_id', run.id)
      .order('seq', { ascending: true })
      .limit(400);
    const events = ((evRows ?? []) as RunEventRow[]).map((r) => ({ type: r.type, ...r.payload } as Parameters<typeof BrainView>[0]['events'][number]));
    if (events.some((e) => 'quote_version_id' in e && (e as { quote_version_id?: string }).quote_version_id === versionRow.id)) {
      return events;
    }
    if (events.some((e) => e.type === 'price.totals')) {
      // the version may predate run linkage; use the newest run with a receipt
      return events;
    }
  }
  return [];
}

type JobRow = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  venue_label: string | null;
  public_token: string | null;
  spec: JobSpec;
  approved_version_id: string | null;
  current_version_id: string | null;
};

type JobPageData = {
  job: {
    id: string;
    title: string;
    status: string;
    venueLabel: string | null;
    publicToken: string | null;
    spec: JobSpec;
    approvedVersionId: string | null;
    currentVersionId: string | null;
  };
  versions: VersionRow[];
  selected: VersionRow;
  openQuestion: QuestionRow | null;
  payments: PaymentRow[];
  approval: ApprovalRow | null;
  tiersByCode: Record<string, Tier[]>;
};

async function loadJobPage(jobId: string, selectedVersionParam: string | null): Promise<JobPageData | null> {
  const db = getAdminClient();

  const { data: job } = await db
    .from('jobs')
    .select('id, workspace_id, title, status, venue_label, public_token, spec, approved_version_id, current_version_id')
    .eq('id', jobId)
    .maybeSingle();
  if (!job) return null;
  const jobRow = job as JobRow;

  await assertMember(jobRow.workspace_id);

  const { data: versionRows } = await db
    .from('quote_versions')
    .select('id, version, spec, snapshot, created_at')
    .eq('job_id', jobId)
    .order('version', { ascending: true });
  const versions = (versionRows ?? []) as VersionRow[];

  const requested = Number(selectedVersionParam);
  const selected =
    (Number.isInteger(requested) && requested > 0 ? versions.find((ver) => ver.version === requested) : undefined) ??
    versions[versions.length - 1] ??
    { id: '', version: 0, spec: jobRow.spec, snapshot: null, created_at: '' };

  if (versions.length === 0) {
    return {
      job: {
        id: jobRow.id,
        title: jobRow.title,
        status: jobRow.status,
        venueLabel: jobRow.venue_label,
        publicToken: jobRow.public_token,
        spec: jobRow.spec,
        approvedVersionId: jobRow.approved_version_id,
        currentVersionId: jobRow.current_version_id,
      },
      versions,
      selected,
      openQuestion: null,
      payments: [],
      approval: null,
      tiersByCode: {},
    };
  }

  const toJob = (row: JobRow): JobPageData['job'] => ({
    id: row.id,
    title: row.title,
    status: row.status,
    venueLabel: row.venue_label,
    publicToken: row.public_token,
    spec: row.spec,
    approvedVersionId: row.approved_version_id,
    currentVersionId: row.current_version_id,
  });

  const { data: openQ } = await db
    .from('questions')
    .select('id, prompt, options')
    .eq('job_id', jobId)
    .eq('status', 'open')
    .maybeSingle();

  const { data: paymentRows } = await db
    .from('payments')
    .select('amount_sen, kind, received_on')
    .eq('job_id', jobId)
    .order('received_on', { ascending: true });
  const payments = (paymentRows ?? []) as PaymentRow[];

  const { data: approvalRows } = await db
    .from('approvals')
    .select('reply_draft, quote_version_id')
    .eq('quote_version_id', selected.id);
  const approval = ((approvalRows ?? []) as ApprovalRow[]).find((a) => a.quote_version_id === selected.id) ?? null;

  // tiers for WhyPopover: from the snapshot's item codes via rate_item_tiers
  const itemCodes = new Set<string>();
  for (const l of (selected.snapshot?.lines ?? []) as QuoteResult['lines']) {
    if (l.item_code) itemCodes.add(l.item_code);
  }
  const tiersByCode: Record<string, Tier[]> = {};
  if (itemCodes.size > 0) {
    const { data: tierRows } = await db
      .from('rate_item_tiers')
      .select('tier_label, min_value, max_value, rate_sen, cost_sen, rate_items!inner(code)')
      .eq('workspace_id', jobRow.workspace_id)
      .in('rate_items.code', Array.from(itemCodes));
    for (const t of (tierRows ?? []) as unknown as {
      rate_items: { code: string };
      tier_label: string;
      min_value: number;
      max_value: number | null;
      rate_sen: number;
      cost_sen: number | null;
    }[]) {
      const list = tiersByCode[t.rate_items.code] ?? [];
      list.push({
        label: t.tier_label,
        min: t.min_value,
        max: t.max_value,
        rate_sen: Number(t.rate_sen),
        cost_sen: t.cost_sen === null ? null : Number(t.cost_sen),
      });
      tiersByCode[t.rate_items.code] = list;
    }
  }

  return {
    job: toJob(jobRow),
    versions,
    selected,
    openQuestion: (openQ ?? null) as QuestionRow | null,
    payments,
    approval,
    tiersByCode,
  };
}

const TABS = ['quote', 'brain', 'diff', 'audit', 'gear'] as const;
type Tab = (typeof TABS)[number];

export default async function JobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ v?: string; tab?: string }>;
}): Promise<React.ReactElement> {
  const { id } = await params;
  const { v, tab } = await searchParams;
  const t = await getDict();

  const cookieStore = await cookies();
  const lang: 'en' | 'ms' = cookieStore.get('lang')?.value === 'ms' ? 'ms' : 'en';

  const loaded = await loadJobPage(id, v ?? null);
  if (!loaded) notFound();
  const activeTabParam = TABS.includes(tab as Tab) ? tab : 'quote';

  // Brain tab: replay the run events that produced the selected version (B49)
  const brainEvents =
    activeTabParam === 'brain' && loaded.versions.length > 0 ? await loadBrainReplay(id, loaded.selected) : [];

  // Diff tab: engine diffQuotes between the two versions around the
  // selected one (or ?from=&to= explicit) (B55)
  let diffData: { diff: QuoteDiff; from: VersionRow; to: VersionRow } | null = null;
  if (activeTabParam === 'diff' && loaded.versions.length > 1) {
    const to = loaded.selected;
    const from = loaded.versions.filter((ver) => ver.version < to.version).pop() ?? loaded.versions[0]!;
    if (from.snapshot && to.snapshot) {
      diffData = { diff: diffQuotes(from.snapshot, to.snapshot), from, to };
    }
  }

  // Audit tab: the job's event timeline (B77)
  const auditNodes =
    activeTabParam === 'audit' ? jobAuditTimeline(await listJobEvents(id), t.auditTimeline) : [];

  const { job, versions, selected, openQuestion, payments, approval, tiersByCode } = loaded;
  const snapshot = selected.snapshot;
  const isCurrent = selected.id === job.currentVersionId;
  const activeTab: Tab = TABS.includes(tab as Tab) ? (tab as Tab) : 'quote';

  const tabHref = (key: Tab): string =>
    `/console/jobs/${job.id}?v=${selected.version || 1}${key !== 'quote' ? `&tab=${key}` : ''}`;

  return (
    <div>
      <JobHeader
        job={{
          id: job.id,
          title: job.title,
          status: job.status,
          showDates: job.spec.show_dates ?? [],
          rehearsalDates: job.spec.rehearsal_dates ?? [],
          venueLabel: job.venueLabel ?? job.spec.venue?.label ?? null,
          pax: job.spec.pax ?? null,
          clientLabel: job.spec.client_label ?? null,
          hasClash: snapshot?.capacity?.has_clash ?? false,
        }}
        versions={versions.map((ver) => ({ version: ver.version, approved: ver.id === job.approvedVersionId }))}
        selectedVersion={selected.version || 1}
        strings={{ ...t.job.header, status: t.job.status }}
        deleteStrings={{ confirm: 'confirm', cancel: t.common.cancel, label: 'Delete job' }}
      />

      {!isCurrent && versions.length > 1 ? (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{t.job.quote.stale}</div>
      ) : null}

      {/* Tabs */}
      <div className="mb-4 flex gap-2 overflow-x-auto">
        {TABS.map((key) => (
          <Link
            key={key}
            href={tabHref(key)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ${
              activeTab === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {t.job.tabs[key]}
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          {activeTab === 'quote' ? (
            snapshot ? (
              <div className="space-y-4">
                <QuoteTable
                  lines={snapshot.lines}
                  unpriced={snapshot.unpriced}
                  tiersByCode={tiersByCode}
                  strings={{
                    ...t.job.quote,
                    categoryLabel: (c) => (t.job.quote.category as Record<string, string>)[c] ?? c,
                  }}
                />
                <TotalsBlock totals={snapshot.totals} strings={t.common} />
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-500">{t.job.quote.noLines}</p>
            )
          ) : null}

          {activeTab === 'brain' ? (
            brainEvents.length > 0 ? (
              <BrainTab
                jobId={job.id}
                quoteVersionId={selected.id || null}
                events={brainEvents}
                strings={{
                  transcript: 'Transcript',
                  spec: 'What Setia understood',
                  match: 'Matched to rate card',
                  receipt: 'Quote',
                  capacity: 'Gear check',
                  question: 'Question',
                  ready: 'Draft ready',
                  error: 'Run failed',
                  skip: 'Skip',
                  receiptSubtotal: t.common.subtotal,
                  receiptTotal: t.common.total,
                  receiptDeposit: t.common.deposit,
                  receiptAutoTag: t.job.quote.autoTag,
                  receiptUnpriced: t.job.quote.unpriced,
                }}
              />
            ) : (
              <ShellCard label={t.job.tabs.brain} />
            )
          ) : null}
          {activeTab === 'diff' ? (
            diffData ? (
              <DiffView
                diff={diffData.diff}
                fromVersion={diffData.from.version}
                toVersion={diffData.to.version}
                fromLabel={diffData.from.id === job.approvedVersionId ? t.job.version.approved : ''}
                toLabel={diffData.to.id === job.currentVersionId ? t.job.tabs.quote : ''}
                beforeSpec={diffData.from.spec}
                afterSpec={diffData.to.spec}
                strings={{
                  lines: t.job.tabs.diff,
                  totals: t.common.total,
                  dates: t.job.header.show,
                  gear: t.job.tabs.gear,
                  crew: t.job.quote.category.crew,
                  show: t.job.header.show,
                  rehearsal: t.job.header.rehearsal,
                  unchanged: '—',
                  personDays: 'pd',
                  newClashes: t.job.header.clashBadge,
                }}
              />
            ) : (
              <ShellCard label={t.job.tabs.diff} />
            )
          ) : null}
          {activeTab === 'audit' ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{t.job.tabs.audit}</h3>
              <AuditTimeline nodes={auditNodes} strings={t.auditTimeline} />
            </section>
          ) : null}
          {activeTab === 'gear' ? (
            snapshot ? (
              <div className="space-y-4">
                {/* Gear list from the selected version */}
                {snapshot.gear_list.length > 0 ? (
                  <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t.job.tabs.gear}</h3>
                    <table className="w-full text-sm">
                      <tbody>
                        {snapshot.gear_list.map((g) => (
                          <tr key={g.code} className="border-b border-slate-100 last:border-0">
                            <td className="py-1.5 text-slate-700">{g.name}</td>
                            <td className="py-1.5 text-right tabular-nums font-medium text-slate-900">
                              {g.quantity} <span className="text-xs font-normal text-slate-500">{g.unit_label}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                ) : null}

                {/* Crew call per date */}
                {snapshot.crew_list.length > 0 ? (
                  <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t.job.quote.category.crew}</h3>
                    <table className="w-full text-sm">
                      <tbody>
                        {snapshot.crew_list.map((c) => (
                          <tr key={c.code} className="border-b border-slate-100 last:border-0">
                            <td className="py-1.5 text-slate-700">{c.name}</td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600">
                              {c.quantity} × {c.show_days + c.rehearsal_days} {t.job.header.rehearsal.toLowerCase() === 'raptai' ? 'hari' : 'days'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                ) : null}

                <CapacityCard
                  jobId={job.id}
                  report={snapshot.capacity}
                  strings={{
                    title: t.job.header.clashBadge,
                    draftSubrental: 'Draft sub-rental request',
                    copy: t.common.copy,
                    copied: t.common.copied,
                    subrentCost: 'Est. cost',
                    status: { ok: 'ok', tight: 'tight', tentative_conflict: 'tentative', clash: 'clash' },
                  }}
                />
              </div>
            ) : (
              <ShellCard label={t.job.tabs.gear} />
            )
          ) : null}
        </div>

        <aside>
          <ActionRail
            jobId={job.id}
            versionId={isCurrent && selected.id ? selected.id : null}
            version={selected.version || 1}
            canApprove={snapshot?.can_approve ?? false}
            unpricedCount={snapshot?.unpriced.length ?? 0}
            hasOpenQuestion={openQuestion !== null}
            warnings={snapshot?.warnings ?? []}
            openQuestion={
              openQuestion
                ? {
                    id: openQuestion.id,
                    code: '',
                    question: openQuestion.prompt,
                    options: (openQuestion.options ?? []).map((o) => ({ id: o.id, label: o.label })),
                  }
                : null
            }
            lang={lang}
            approval={
              approval
                ? {
                    replyDraft: approval.reply_draft ?? '',
                    pdfUrl: `/api/quotes/${selected.id}/pdf`,
                    publicUrl: job.publicToken ? `${publicEnv().NEXT_PUBLIC_APP_URL}/q/${job.publicToken}` : null,
                  }
                : null
            }
            payments={payments}
            totals={{
              depositRequiredSen: Number(snapshot?.totals.deposit_required_sen ?? 0),
              amountPaidSen: Number(snapshot?.totals.amount_paid_sen ?? 0),
              balanceDueSen: Number(snapshot?.totals.balance_due_sen ?? 0),
              depositOutstandingSen: Number(snapshot?.totals.deposit_outstanding_sen ?? 0),
            }}
            strings={{
              question: t.job.question,
              action: t.job.action,
              common: { copy: t.common.copy, copied: t.common.copied, retry: t.common.retry },
            }}
            stringsPayments={{ ...t.job.payments, paid: t.common.paid }}
            margin={snapshot?.margin ?? null}
            stringsMargin={t.marginCard}
          />
        </aside>
      </div>
    </div>
  );
}

function ShellCard({ label }: { label: string }): React.ReactElement {
  return <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-500">{label}</div>;
}
