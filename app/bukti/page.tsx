/**
 * app/bukti/page.tsx — public real-usage stats (TECH §8.10, B65).
 * Header "Real usage by Team Sound & Light (with consent)", stat tiles,
 * median-time vs baseline bar, extraction accuracy, 14-day activity chart,
 * footnotes (sources, sandbox excluded count, anonymisation, last
 * updated). Headline numbers are real_user only; real_revoiced is
 * disclosed separately. No raw transcripts. ISR revalidate 60. Empty
 * state before data: "Live from 5 Dec 2026".
 */

import { BarChart3, Users2 } from 'lucide-react';
import { getDict, type Dict } from '@/lib/i18n';
import { buktiStats, type BuktiStats } from '@/lib/db/queries/bukti';
import { formatRM } from '@/lib/engine/money';

export const revalidate = 60;

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }): React.ReactElement {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-slate-500">{sub}</p> : null}
    </div>
  );
}

function medianVsBaseline(stats: BuktiStats, b: Dict['bukti']): React.ReactElement {
  const median = stats.median_minutes_to_approval;
  const baseline = stats.baseline_median_minutes;
  const max = Math.max(median ?? 0, baseline ?? 0, 1);
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{b.medianTitle}</p>
      {median === null ? (
        <p className="mt-2 text-sm text-slate-500">—</p>
      ) : (
        <div className="mt-3 space-y-2">
          <div>
            <div className="mb-1 flex justify-between text-xs text-slate-600">
              <span>Setia</span>
              <span className="tabular-nums">{median} {b.medianMinutes}</span>
            </div>
            <div className="h-3 rounded-full bg-slate-100">
              <div className="h-3 rounded-full bg-emerald-500" style={{ width: `${Math.max(4, (median / max) * 100)}%` }} />
            </div>
          </div>
          {baseline !== null ? (
            <div>
              <div className="mb-1 flex justify-between text-xs text-slate-600">
                <span>{b.baseline}</span>
                <span className="tabular-nums">{baseline} {b.medianMinutes}</span>
              </div>
              <div className="h-3 rounded-full bg-slate-100">
                <div className="h-3 rounded-full bg-slate-400" style={{ width: `${Math.max(4, (baseline / max) * 100)}%` }} />
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default async function BuktiPage(): Promise<React.ReactElement> {
  const t = await getDict();
  const b = t.bukti;
  let stats: BuktiStats | null = null;
  try {
    stats = await buktiStats();
  } catch {
    stats = null; // DB unreachable → empty state
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 md:px-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">{b.header}</h1>
      </header>

      {!stats ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-lg font-medium text-slate-700">{b.empty}</p>
          <p className="mt-1 text-sm text-slate-500">{b.notConfigured}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Tile label={b.quotesGenerated} value={String(stats.quotes_generated)} />
            <Tile label={b.quotesApproved} value={String(stats.quotes_approved)} />
            <Tile label={b.changeOrders} value={String(stats.change_orders)} />
            <Tile label={b.questionsAsked} value={String(stats.questions_asked)} />
            <Tile label={b.clashes} value={String(stats.clashes_raised + stats.subrental_alerts)} />
            <Tile label={b.totalQuoted} value={formatRM(stats.total_rm_quoted_sen)} />
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {medianVsBaseline(stats, b)}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{b.accuracy}</p>
              {stats.extraction_accuracy ? (
                <>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                    {(stats.extraction_accuracy.pct_bps / 100).toFixed(1)}%
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {stats.extraction_accuracy.fields_marked} {b.fieldsMarked}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-slate-500">—</p>
              )}
            </div>
          </div>

          {/* 14-day activity chart (inline bars; no client JS) */}
          <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-500">
              <BarChart3 className="h-4 w-4" aria-hidden /> {b.activity}
            </div>
            {stats.daily.length === 0 ? (
              <p className="text-sm text-slate-500">—</p>
            ) : (
              <div className="flex items-end gap-1" role="img" aria-label={b.activity}>
                {stats.daily.map((d) => {
                  const maxV = Math.max(...stats!.daily.map((x) => x.quotes + x.changes), 1);
                  const total = d.quotes + d.changes;
                  return (
                    <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex w-full items-end justify-center" style={{ height: '4rem' }}>
                        <div
                          className="w-3 rounded-t bg-slate-800"
                          style={{ height: `${Math.max(6, (total / maxV) * 100)}%` }}
                          title={`${d.date}: ${d.quotes + d.changes}`}
                        />
                      </div>
                      <span className="text-[10px] tabular-nums text-slate-400">{d.date.slice(8)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* footnotes */}
          <footer className="mt-6 space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-500">
            <p className="flex items-start gap-1">
              <Users2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {b.footSource.replace('{n}', String(stats.sandbox_runs_excluded))}
            </p>
            {stats.revoiced.quotes + stats.revoiced.changes > 0 ? (
              <p>{b.revoiced.replace('{n}', String(stats.revoiced.quotes + stats.revoiced.changes))}</p>
            ) : null}
            <p>{b.lastUpdated.replace('{time}', new Date(stats.updated_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' }))}</p>
            <p>Since {stats.since}.</p>
          </footer>
        </>
      )}
    </main>
  );
}
