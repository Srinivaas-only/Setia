/**
 * components/diff/TotalsDelta.tsx — totals before → after with coloured
 * deltas (TECH §8.4): subtotal, SST, total, deposit required, paid,
 * balance due. Counts from before to after over 600 ms (useCountUp with
 * the after value; before shown struck). Money right-aligned tabular.
 */

'use client';

import type { QuoteDiff } from '@/lib/engine/diff';
import { formatRM } from '@/lib/engine/money';
import { ArrowDown, ArrowUp } from 'lucide-react';

type Row = { key: string; label: string; before: number; after: number; delta: number };

const LABELS: Record<string, { key: string; label: string }> = {
  subtotal_sen: { key: 'subtotal_sen', label: 'Subtotal' },
  tax_sen: { key: 'tax_sen', label: 'SST' },
  total_sen: { key: 'total_sen', label: 'Total' },
  deposit_required_sen: { key: 'deposit_required_sen', label: 'Deposit required' },
  amount_paid_sen: { key: 'amount_paid_sen', label: 'Paid' },
  balance_due_sen: { key: 'balance_due_sen', label: 'Balance due' },
  discount_total_sen: { key: 'discount_total_sen', label: 'Discounts' },
  deposit_outstanding_sen: { key: 'deposit_outstanding_sen', label: 'Outstanding deposit' },
};

export function TotalsDelta({ totals }: { totals: QuoteDiff['totals'] }): React.ReactElement {
  const rows: Row[] = [];
  for (const [field, meta] of Object.entries(LABELS)) {
    const entry = (totals as Record<string, { before: number; after: number; delta: number } | undefined>)[field];
    if (entry) rows.push({ ...meta, before: entry.before, after: entry.after, delta: entry.delta });
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[340px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2 font-medium" />
            <th className="px-3 py-2 text-right font-medium">v−</th>
            <th className="px-3 py-2 text-right font-medium">v+</th>
            <th className="px-3 py-2 text-right font-medium">Δ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-b border-slate-100 ${r.key === 'total_sen' || r.key === 'balance_due_sen' ? 'font-semibold' : ''}`}>
              <td className="px-3 py-2 text-slate-700">{r.label}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400 line-through">{formatRM(r.before)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-900">{formatRM(r.after)}</td>
              <td className="px-3 py-2 text-right">
                <span
                  className={`inline-flex items-center gap-1 tabular-nums font-medium ${
                    r.delta > 0 ? 'text-emerald-700' : r.delta < 0 ? 'text-red-700' : 'text-slate-400'
                  }`}
                >
                  {r.delta > 0 ? <ArrowUp className="h-3 w-3" aria-hidden /> : r.delta < 0 ? <ArrowDown className="h-3 w-3" aria-hidden /> : null}
                  {r.delta === 0 ? formatRM(0) : `${r.delta > 0 ? '+' : ''}${formatRM(r.delta)}`}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
