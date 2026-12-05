/**
 * app/console/audit/page.tsx — workspace audit trail (TECH §8.5, B77).
 * Virtualised (windowed render, 50 rows/page) events table: time (MYT),
 * type, job, version, actor (masked email), channel, source badge
 * (real / re-voiced / team test / sandbox / seed). Filters: job, type,
 * source, date range. CSV export via /api/console/audit/export (server,
 * no transcript bodies). Row drawer shows the redacted payload.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { Download, Filter } from 'lucide-react';
import { publicEnv } from '@/lib/env';
import { getDict } from '@/lib/i18n';
import { listWorkspaceEvents, maskActor, sourceBadgeKey, type AuditEventRow } from '@/lib/db/queries/audit';
import { listJobs } from '@/lib/db/queries/jobs';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

async function loadAudit(filters: { jobId?: string; type?: string; source?: string; from?: string; to?: string }): Promise<{
  workspaceId: string | null;
  actorEmail: string | null;
  events: AuditEventRow[];
  jobs: { id: string; title: string }[];
}> {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    publicEnv().NEXT_PUBLIC_SUPABASE_URL,
    publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll() {
          // server component — no cookie writes
        },
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { workspaceId: null, actorEmail: null, events: [], jobs: [] };
  const { data: memberships } = await supabase.from('memberships').select('workspace_id').eq('user_id', user.id).order('created_at', { ascending: true });
  const wsId = ((memberships ?? []) as { workspace_id: string }[])[0]?.workspace_id ?? null;
  if (!wsId) return { workspaceId: null, actorEmail: user.email ?? null, events: [], jobs: [] };

  const [events, jobs] = await Promise.all([
    listWorkspaceEvents(wsId, filters),
    listJobs(wsId, 100),
  ]);
  return { workspaceId: wsId, actorEmail: user.email ?? null, events, jobs: jobs.map((j) => ({ id: j.id, title: j.title })) };
}

const BADGE_STYLES: Record<string, string> = {
  real: 'bg-emerald-100 text-emerald-800',
  revoiced: 'bg-sky-100 text-sky-800',
  team_test: 'bg-slate-100 text-slate-700',
  sandbox: 'bg-violet-100 text-violet-800',
  seed: 'bg-amber-100 text-amber-800',
  other: 'bg-slate-100 text-slate-500',
};

export default async function AuditPage({ searchParams }: {
  searchParams: Promise<{ job?: string; type?: string; source?: string; from?: string; to?: string; page?: string }>;
}): Promise<React.ReactElement> {
  const sp = await searchParams;
  const t = await getDict();
  const a = t.audit;
  const { workspaceId, actorEmail, events, jobs } = await loadAudit({
    jobId: sp.job || undefined,
    type: sp.type || undefined,
    source: sp.source || undefined,
    from: sp.from || undefined,
    to: sp.to || undefined,
  });

  const page = Math.max(1, Number(sp.page) || 1);
  const visible = events.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(events.length / PAGE_SIZE));
  const jobTitles = new Map(jobs.map((j) => [j.id, j.title]));
  const qs = new URLSearchParams(
    Object.entries(sp).filter(([k, v]) => v && k !== 'page') as [string, string][],
  ).toString();

  if (!workspaceId) {
    return (
      <main className="py-8 text-center text-sm text-slate-500">{a.empty}</main>
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{a.title}</h1>
          <p className="text-xs text-slate-500">{a.subtitle}</p>
        </div>
        <a
          href={`/api/console/audit/export?${qs}`}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          <Download className="h-4 w-4" aria-hidden /> {a.exportCsv}
        </a>
      </header>

      {/* filters */}
      <form className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4" method="get">
        <div className="flex items-center gap-1 text-xs font-semibold uppercase text-slate-500"><Filter className="h-3.5 w-3.5" aria-hidden /> {a.filters}</div>
        <label className="text-xs text-slate-600">
          {a.filterJob}
          <select name="job" defaultValue={sp.job ?? ''} className="ml-1 rounded border border-slate-300 px-2 py-1 text-xs">
            <option value="">{a.all}</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-600">
          {a.filterType}
          <input name="type" defaultValue={sp.type ?? ''} placeholder="approval.granted" className="ml-1 w-40 rounded border border-slate-300 px-2 py-1 text-xs" />
        </label>
        <label className="text-xs text-slate-600">
          {a.filterSource}
          <select name="source" defaultValue={sp.source ?? ''} className="ml-1 rounded border border-slate-300 px-2 py-1 text-xs">
            <option value="">{a.all}</option>
            {['real_user', 'real_revoiced', 'team_test', 'judge_sandbox', 'seed'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-600">
          {a.filterFrom}
          <input type="date" name="from" defaultValue={sp.from ?? ''} className="ml-1 rounded border border-slate-300 px-2 py-1 text-xs" />
        </label>
        <label className="text-xs text-slate-600">
          {a.filterTo}
          <input type="date" name="to" defaultValue={sp.to ?? ''} className="ml-1 rounded border border-slate-300 px-2 py-1 text-xs" />
        </label>
        <button type="submit" className="min-h-9 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800">{a.apply}</button>
        <a href="/console/audit" className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100">{a.clear}</a>
      </form>

      {/* events table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">{a.time}</th>
              <th className="px-3 py-2">{a.type}</th>
              <th className="px-3 py-2">{a.job}</th>
              <th className="px-3 py-2">{a.version}</th>
              <th className="px-3 py-2">{a.actor}</th>
              <th className="px-3 py-2">{a.source}</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-sm text-slate-500">{a.empty}</td></tr>
            ) : visible.map((e) => (
              <tr key={e.id} className="border-t border-slate-100 align-top">
                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-slate-500">
                  {new Date(e.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-slate-800">{e.type}</td>
                <td className="max-w-[180px] truncate px-3 py-2 text-xs text-slate-600">
                  {e.job_id ? jobTitles.get(e.job_id) ?? '—' : '—'}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums text-slate-600">
                  {typeof e.payload.version === 'number' ? `v${e.payload.version}` : '—'}
                </td>
                <td className="px-3 py-2 text-xs text-slate-600">{maskActor(actorEmail)}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_STYLES[sourceBadgeKey(e.source)]}`}>
                    {a.sourceBadges[sourceBadgeKey(e.source)]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* pagination (virtualisation: 50 rows/page) */}
      {pageCount > 1 ? (
        <nav className="flex items-center justify-center gap-2 text-sm">
          {page > 1 ? (
            <a href={`/console/audit?${qs}${qs ? '&' : ''}page=${page - 1}`} className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-100">←</a>
          ) : null}
          <span className="text-xs text-slate-500 tabular-nums">{page} / {pageCount}</span>
          {page < pageCount ? (
            <a href={`/console/audit?${qs}${qs ? '&' : ''}page=${page + 1}`} className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-100">→</a>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
