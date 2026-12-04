/**
 * components/diff/DiffLine.tsx — one changed line (TECH §8.4): removed red
 * strike-through, added green, changed amber with old → new per changed
 * field. Money right-aligned tabular numerals via formatRM.
 */

'use client';

import { ArrowRight } from 'lucide-react';
import type { LineDelta } from '@/lib/engine/diff';
import { formatRM } from '@/lib/engine/money';

export function DiffLine({ line }: { line: LineDelta }): React.ReactElement {
  const { change, before, after, fields, amount_delta_sen } = line;

  return (
    <div className="text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className={`font-medium ${change === 'removed' ? 'text-red-700 line-through' : change === 'added' ? 'text-emerald-700' : 'text-amber-800'}`}>
          {line.name}
        </span>
        <span
          className={`tabular-nums font-medium ${
            amount_delta_sen > 0 ? 'text-emerald-700' : amount_delta_sen < 0 ? 'text-red-700' : 'text-slate-600'
          }`}
        >
          {amount_delta_sen > 0 ? '+' : ''}
          {formatRM(amount_delta_sen)}
        </span>
      </div>

      {change === 'changed' && before && after ? (
        <dl className="mt-1 space-y-0.5">
          {fields.map((f) => (
            <div key={f} className="flex items-center justify-between gap-2 text-xs">
              <dt className="text-slate-500">{f}</dt>
              <dd className="flex items-center gap-1.5 tabular-nums text-slate-700">
                <span className="text-slate-400 line-through">{fieldValue(before, f)}</span>
                <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />
                <span className="font-medium text-slate-900">{fieldValue(after, f)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {change === 'added' && after ? (
        <p className="mt-1 text-xs tabular-nums text-slate-600">{formatRM(after.amount_sen)}</p>
      ) : null}
      {change === 'removed' && before ? (
        <p className="mt-1 text-xs tabular-nums text-slate-400 line-through">{formatRM(before.amount_sen)}</p>
      ) : null}
    </div>
  );
}

function fieldValue(line: NonNullable<LineDelta['before']> | NonNullable<LineDelta['after']>, field: string): string {
  switch (field) {
    case 'quantity':
      return String(line.quantity);
    case 'days':
      return String(line.days ?? '—');
    case 'hours':
      return line.hours === null ? '—' : String(line.hours);
    case 'pax':
      return line.pax === null ? '—' : String(line.pax);
    case 'unit_rate_sen':
      return formatRM(line.unit_rate_sen);
    case 'tier_label':
      return line.tier_label ?? '—';
    case 'amount_sen':
      return formatRM(line.amount_sen);
    case 'discount_sen':
      return formatRM(line.discount_sen);
    default:
      return '—';
  }
}
