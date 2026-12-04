/**
 * components/ratecard/ImportReview.tsx — review + confirm an import
 * proposal (TECH §7.11/§8.6, B78/B79). Rows with needs_review get an
 * amber highlight + the source text beside them; rate edits parse RM
 * input via parseRMInput to integer sen. Confirm posts edited items +
 * inventory (+ activate flag) to .../confirm, then shows the result.
 * Mobile-first: table becomes cards under md; tap targets ≥ 44px.
 */

'use client';

import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { ImportProposal } from '@/lib/ai/ratecard-import';
import type { Dict } from '@/lib/i18n';

type CubaStrings = Dict['ratecardImport'];

type EditedItem = ImportProposal['items'][number] & { rate_input: string };

export function ImportReview({ workspaceId, importId, proposal, strings, initialStatus }: {
  workspaceId: string;
  importId: string;
  proposal: ImportProposal;
  strings: CubaStrings;
  initialStatus: string;
}): React.ReactElement {
  const [items, setItems] = useState<EditedItem[]>(proposal.items.map((i) => ({ ...i, rate_input: (i.rate_sen / 100).toFixed(2) })));
  const [activate, setActivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ version: number; item_count: number } | null>(null);
  const done = initialStatus !== 'proposed' || result !== null;

  const setRate = (tempId: string, input: string): void => {
    setItems((prev) => prev.map((i) => {
      if (i.temp_id !== tempId) return i;
      const rm = Number(input.replace(/[^0-9.]/g, ''));
      const sen = Number.isFinite(rm) ? Math.round(rm * 100) : 0;
      // parseRM-style: "1,250.00" → 125000 sen
      const parsed = Number(input.replace(/,/g, '')) * 100;
      const safeSen = Number.isFinite(parsed) ? Math.round(parsed) : sen;
      return { ...i, rate_input: input, rate_sen: safeSen };
    }));
  };

  const confirm = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/ratecard/import/${importId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((i) => ({
            code: i.code,
            name: i.name,
            category: i.category,
            unit_type: i.unit_type === 'flat' || i.unit_type === 'per_pax' || i.unit_type === 'per_hour' || i.unit_type === 'per_unit' ? i.unit_type : 'per_day',
            unit_label: i.unit_label,
            rate_sen: i.rate_sen,
            cost_sen: i.cost_sen,
            tiers: i.tiers.map((t) => ({ label: t.label, min: t.min, max: t.max, rate_sen: t.rate_sen })),
            aliases: i.aliases,
          })),
          inventory: proposal.inventory.map((inv) => ({ code: inv.code, name: inv.name, quantity_owned: inv.quantity_owned })),
          activate,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? strings.error);
        return;
      }
      const body = (await res.json()) as { version: number; item_count: number };
      setResult(body);
    } catch {
      setError(strings.error);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-6 text-center">
        <p className="text-sm font-medium text-emerald-800">
          {strings.confirmed.replace('{n}', String(result.version)).replace('{count}', String(result.item_count))}
        </p>
        <a href="/console/ratecard" className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-emerald-400 px-4 text-sm font-medium text-emerald-800 hover:bg-emerald-100">
          {strings.cancel}
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold text-slate-900">{strings.reviewTitle}</h2>
        <p className="text-xs text-slate-500">{strings.subtitle}</p>
      </header>

      {proposal.warnings.length > 0 ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-amber-900">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden /> {strings.warnings}
          </p>
          <ul className="list-disc pl-4 text-xs text-amber-800">
            {proposal.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      ) : null}

      {/* items table (cards on mobile) */}
      {items.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">{strings.noItems}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">{strings.item}</th>
                <th className="px-3 py-2">{strings.sourceText}</th>
                <th className="px-3 py-2 text-right">{strings.rate}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.temp_id} className={`border-t border-slate-100 ${i.needs_review ? 'bg-amber-50/60' : ''}`}>
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{i.name}</p>
                    <p className="text-xs text-slate-400">{i.code} · {i.category} · {i.unit_label}</p>
                    {i.needs_review ? (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                        <TriangleAlert className="h-3 w-3" aria-hidden /> {strings.needsReview}
                      </span>
                    ) : null}
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-2 text-xs text-slate-500">{i.source_text}</td>
                  <td className="px-3 py-2 text-right">
                    <input
                      value={i.rate_input}
                      onChange={(e) => setRate(i.temp_id, e.target.value)}
                      disabled={done}
                      inputMode="decimal"
                      className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm tabular-nums"
                      aria-label={`${i.name} rate`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* confirm */}
      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} disabled={done} className="h-4 w-4" />
          {strings.confirmActivate}
        </label>
        <button
          type="button"
          disabled={busy || done || items.length === 0}
          onClick={() => void confirm()}
          className="min-h-11 w-full rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {busy ? strings.confirming : strings.confirm}
        </button>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <a href="/console/ratecard" className="block min-h-11 rounded-lg border border-slate-300 px-4 py-3 text-center text-sm font-medium text-slate-700 hover:bg-slate-100">{strings.cancel}</a>
      </div>
    </div>
  );
}
