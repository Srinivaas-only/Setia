/**
 * components/console/CapacityCard.tsx — capacity rows per date with status
 * colours + "Draft sub-rental request" (TECH §8.3 Gear & crew, B56).
 * Status colours: ok green / tight grey / tentative amber / clash red.
 * Sub-rental draft text comes from POST /api/jobs/[id]/subrental (templated,
 * no AI). Money right-aligned tabular numerals.
 */

'use client';

import { useState } from 'react';
import { Copy, Check, Truck } from 'lucide-react';
import type { CapacityReport } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';

export type CapacityCardStrings = {
  title: string;
  draftSubrental: string;
  copy: string;
  copied: string;
  subrentCost: string;
  status: { ok: string; tight: string; tentative_conflict: string; clash: string };
};

const STATUS_STYLES: Record<string, string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  tight: 'bg-slate-200 text-slate-700',
  tentative_conflict: 'bg-amber-100 text-amber-800',
  clash: 'bg-red-100 text-red-700',
};

export function CapacityCard({
  jobId,
  report,
  strings,
}: {
  jobId: string;
  report: CapacityReport | null;
  strings: CapacityCardStrings;
}): React.ReactElement | null {
  const [subrentText, setSubrentText] = useState<Record<string, string>>({});
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!report || report.rows.length === 0) return null;

  async function draftSubrental(inventoryCode: string): Promise<void> {
    setBusyCode(inventoryCode);
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${jobId}/subrental`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inventory_code: inventoryCode }),
      });
      const body = (await res.json()) as { text?: string; error?: { message?: string } };
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Failed (${res.status})`);
        return;
      }
      setSubrentText((prev) => ({ ...prev, [inventoryCode]: body.text ?? '' }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyCode(null);
    }
  }

  async function copy(text: string, code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setError('Clipboard unavailable.');
    }
  }

  // group rows per item, one row per date
  const byItem = new Map<string, typeof report.rows>();
  for (const row of report.rows) {
    const list = byItem.get(row.inventory_code) ?? [];
    list.push(row);
    byItem.set(row.inventory_code, list);
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-800">{strings.title}</h2>
      <div className="mt-3 space-y-3">
        {Array.from(byItem.entries()).map(([code, rows]) => {
          const worst = report.items.find((it) => it.inventory_code === code)?.worst_status ?? 'ok';
          const clash = worst === 'clash';
          return (
            <div key={code} className={`rounded-lg border p-3 ${clash ? 'border-red-200 bg-red-50' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-800">{rows[0]!.name}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[worst] ?? STATUS_STYLES.ok}`}>
                  {strings.status[worst] ?? worst}
                </span>
              </div>
              <table className="mt-2 w-full text-xs">
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${code}-${r.date}`}>
                      <td className="py-0.5 text-slate-500">{r.date}</td>
                      <td className="py-0.5 text-right tabular-nums text-slate-600">
                        {r.needed}/{r.owned}
                      </td>
                      <td className="py-0.5 text-right">
                        <span
                          className={`tabular-nums font-medium ${r.shortfall > 0 ? 'text-red-700' : 'text-slate-500'}`}
                        >
                          {r.shortfall > 0 ? `−${r.shortfall}` : `${r.available} free`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {clash ? (
                <div className="mt-2">
                  {subrentText[code] ? (
                    <div className="rounded-lg bg-white p-2 text-xs text-slate-700">
                      <p className="whitespace-pre-wrap">{subrentText[code]}</p>
                      <button
                        type="button"
                        onClick={() => void copy(subrentText[code]!, code)}
                        className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        {copiedCode === code ? <Check className="h-3 w-3 text-emerald-600" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
                        {copiedCode === code ? strings.copied : strings.copy}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busyCode === code}
                      onClick={() => void draftSubrental(code)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Truck className="h-3.5 w-3.5" aria-hidden />
                      {strings.draftSubrental}
                    </button>
                  )}
                  {report.items.find((it) => it.inventory_code === code)?.subrent ? (
                    <p className="mt-1 text-xs text-slate-500">
                      {strings.subrentCost}:{' '}
                      {formatRM(report.items.find((it) => it.inventory_code === code)!.subrent!.total_cost_sen)}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </section>
  );
}
