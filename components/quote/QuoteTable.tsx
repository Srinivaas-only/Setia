/**
 * components/quote/QuoteTable.tsx — priced lines grouped by category with
 * WhyPopover + unpriced red "Fix" rows (TECH §8.3, B47).
 *
 * Mobile-first 360 px; money right-aligned tabular numerals via formatRM
 * only. Inline qty edit → onChangeQuantity → POST /ops (new version) is
 * wired by the parent. No emoji; lucide icons only.
 */

'use client';

import { Fragment, useState } from 'react';
import { CircleHelp, Wrench } from 'lucide-react';
import type { QuoteLine, UnpricedLine, Tier } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';

export type QuoteTableStrings = {
  qty: string;
  days: string;
  rate: string;
  amount: string;
  item: string;
  why: string;
  fix: string;
  unpriced: string;
  autoTag: string;
  categoryLabel: (category: string) => string;
};

export type QuoteTableProps = {
  lines: QuoteLine[];
  unpriced: UnpricedLine[];
  /** Catalogue tiers per item code (for the WhyPopover tier table). */
  tiersByCode: Record<string, Tier[]>;
  strings: QuoteTableStrings;
  /** Qty edit → parent posts ops (creates a new version). Null = read-only. */
  onEditQuantity?: (line: QuoteLine, quantity: number) => void;
  /** "Fix" on an unpriced line → parent opens the question / picker. */
  onFix?: (line: UnpricedLine) => void;
};

function WhyPopover({
  line,
  tiers,
  strings,
}: {
  line: QuoteLine;
  tiers: Tier[] | undefined;
  strings: QuoteTableStrings;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={strings.why}
        onClick={() => setOpen((v) => !v)}
        className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
      >
        <CircleHelp className="h-4 w-4" aria-hidden />
      </button>
      {open ? (
        <span
          role="tooltip"
          className="absolute left-0 top-7 z-20 block w-64 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg"
        >
          <span className="block font-medium text-slate-700">{strings.why}</span>
          <span className="mt-1 block text-slate-600">{line.explanation}</span>
          {line.origin === 'companion' && line.parent_codes.length > 0 ? (
            <span className="mt-1 block text-slate-500">— {strings.autoTag}: {line.parent_codes.join(', ')}</span>
          ) : null}
          {tiers && tiers.length > 0 ? (
            <span className="mt-2 block">
              <span className="block font-medium text-slate-700">{line.item_code}</span>
              <table className="mt-1 w-full">
                <tbody>
                  {tiers.map((t) => (
                    <tr key={t.label} className={t.label === line.tier_label ? 'font-semibold text-slate-900' : 'text-slate-600'}>
                      <td className="py-0.5 pr-2">{t.label} · {t.min}{t.max === null ? '+' : `–${t.max}`}</td>
                      <td className="py-0.5 text-right tabular-nums">{formatRM(t.rate_sen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

export function QuoteTable({
  lines,
  unpriced,
  tiersByCode,
  strings,
  onEditQuantity,
  onFix,
}: QuoteTableProps): React.ReactElement | null {
  if (lines.length === 0 && unpriced.length === 0) return null;

  // group by category, in first-appearance order (engine already sorts)
  const groups = new Map<string, QuoteLine[]>();
  for (const line of lines) {
    const list = groups.get(line.category) ?? [];
    list.push(line);
    groups.set(line.category, list);
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[320px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2 font-medium">{strings.item}</th>
            <th className="px-2 py-2 text-right font-medium">{strings.qty}</th>
            <th className="hidden px-2 py-2 text-right font-medium sm:table-cell">{strings.days}</th>
            <th className="px-2 py-2 text-right font-medium">{strings.rate}</th>
            <th className="px-3 py-2 text-right font-medium">{strings.amount}</th>
          </tr>
        </thead>
        <tbody>
          {Array.from(groups.entries()).map(([category, catLines]) => (
            <Fragment key={`cat-${category}`}>
              <tr className="bg-slate-50">
                <td colSpan={5} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {strings.categoryLabel(category)}
                </td>
              </tr>
              {catLines.map((line) => {
                const editable = onEditQuantity !== undefined && line.kind === 'item' && line.spec_line_id !== null;
                return (
                  <tr key={line.key} className="border-b border-slate-100">
                    <td className="px-3 py-2.5">
                      <span className="flex items-center text-slate-800">
                        {line.name}
                        {line.origin === 'companion' ? (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">{strings.autoTag}</span>
                        ) : null}
                        <WhyPopover line={line} tiers={tiersByCode[line.item_code ?? '']} strings={strings} />
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                      {editable ? (
                        <input
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          defaultValue={line.quantity}
                          aria-label={`${strings.qty}: ${line.name}`}
                          className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right tabular-nums"
                          onBlur={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isInteger(n) && n > 0 && n !== line.quantity) {
                              onEditQuantity?.(line, n);
                            } else {
                              e.target.value = String(line.quantity);
                            }
                          }}
                        />
                      ) : (
                        line.quantity.toLocaleString('en-US')
                      )}
                    </td>
                    <td className="hidden px-2 py-2.5 text-right tabular-nums text-slate-500 sm:table-cell">
                      {line.days ?? '—'}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                      {line.unit_rate_sen > 0 || line.kind === 'item' ? formatRM(line.unit_rate_sen) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">
                      {formatRM(line.amount_sen)}
                    </td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
          {unpriced.map((u) => (
            <tr key={`unpriced-${u.spec_line_id}`} className="border-b border-red-100 bg-red-50">
              <td className="px-3 py-2.5">
                <span className="flex flex-col">
                  <span className="font-medium text-red-700">{u.free_text || u.spec_line_id}</span>
                  <span className="text-xs text-red-500">{strings.unpriced}</span>
                </span>
              </td>
              <td colSpan={4} className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => onFix?.(u)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-700"
                >
                  <Wrench className="h-3.5 w-3.5" aria-hidden />
                  {strings.fix}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
