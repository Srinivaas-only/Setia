/**
 * components/inventory/InventoryTable.tsx — InventoryTable + month heat
 * calendar (TECH §8.7, B58). Rows: code, name, owned, unit, sub-rent cost,
 * supplier label. Calendar: rows = items, columns = days of the current
 * month; cell = used/owned heat (green < 70%, amber ≥ 70%, red > 100%).
 * Money via formatRM only.
 */

'use client';

import { useMemo, useState } from 'react';
import type { InventoryViewRow, AllocationView } from '@/app/console/inventory/page';
import { formatRM } from '@/lib/engine/money';

function heatColor(used: number, owned: number): string {
  if (owned === 0) return 'bg-slate-100';
  const pct = used / owned;
  if (pct > 1) return 'bg-red-500 text-white';
  if (pct >= 0.7) return 'bg-amber-400 text-amber-950';
  if (pct > 0) return 'bg-emerald-300 text-emerald-950';
  return 'bg-emerald-50 text-slate-400';
}

export function InventoryTable({
  rows,
  allocations,
}: {
  rows: InventoryViewRow[];
  allocations: AllocationView[];
}): React.ReactElement {
  const [showCalendar, setShowCalendar] = useState(true);

  const { monthLabel, days, usedByCell } = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const dayList = Array.from({ length: daysInMonth }, (_, i) => `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`);
    const daySet = new Set(dayList);
    const cell = new Map<string, number>();
    for (const a of allocations) {
      for (const d of dayList) {
        if (d >= a.start_date && d <= a.end_date && daySet.has(d)) {
          const key = `${a.inventory_code}|${d}`;
          cell.set(key, (cell.get(key) ?? 0) + a.quantity);
        }
      }
    }
    return {
      monthLabel: now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
      days: dayList,
      usedByCell: cell,
    };
  }, [allocations]);

  return (
    <div className="space-y-4">
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 font-medium">Code</th>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-2 py-2 text-right font-medium">Owned</th>
              <th className="px-2 py-2 font-medium">Unit</th>
              <th className="px-2 py-2 text-right font-medium">Sub-rent/day</th>
              <th className="px-3 py-2 font-medium">Supplier</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className="border-b border-slate-100">
                <td className="px-3 py-2 text-slate-500">{r.code}</td>
                <td className="px-3 py-2 text-slate-800">{r.name}</td>
                <td className="px-2 py-2 text-right tabular-nums font-medium text-slate-900">{r.quantity_owned}</td>
                <td className="px-2 py-2 text-slate-500">{r.unit_label}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                  {r.subrent_cost_sen === null ? '—' : formatRM(r.subrent_cost_sen)}
                </td>
                <td className="px-3 py-2 text-xs text-slate-500">{r.subrent_label ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="p-4 text-sm text-slate-500">No inventory items.</p> : null}
      </section>

      <button
        type="button"
        onClick={() => setShowCalendar((v) => !v)}
        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        {showCalendar ? 'Hide' : 'Show'} bookings calendar
      </button>

      {showCalendar ? (
        <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-3">
          <h2 className="mb-2 text-sm font-semibold text-slate-800">Bookings — {monthLabel}</h2>
          <table className="min-w-[720px] text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white px-2 py-1 text-left font-medium text-slate-500">Item</th>
                {days.map((d) => (
                  <th key={d} className="px-0.5 py-1 text-center font-normal text-slate-400">
                    {Number(d.slice(-2))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code}>
                  <td className="sticky left-0 bg-white px-2 py-1 whitespace-nowrap text-slate-700">{r.name}</td>
                  {days.map((d) => {
                    const used = usedByCell.get(`${r.code}|${d}`) ?? 0;
                    return (
                      <td key={d} className="px-0.5 py-1">
                        <span
                          className={`block rounded px-1 py-0.5 text-center tabular-nums ${heatColor(used, r.quantity_owned)}`}
                          title={`${used}/${r.quantity_owned} on ${d}`}
                        >
                          {used > 0 ? used : ''}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
