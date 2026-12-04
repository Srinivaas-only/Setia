/**
 * components/brain/Receipt.tsx — stage 5 Price (TECH §9.1): receipt panel
 * "prints" downward; each line slides from top (paper-feed, 180 ms), amount
 * counts up 250 ms; subtotal/SST/total/deposit count up 500 ms at the end;
 * companion lines show an "auto" tag. Money right-aligned tabular numerals
 * via formatRM only.
 */

'use client';

import { useEffect, useState } from 'react';
import type { QuoteLine, UnpricedLine, QuoteTotals } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';

/** Count-up hook: animates 0 → sen over `ms`. */
function useCountUp(sen: number | null, ms = 250): string | null {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (sen === null || sen === undefined) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setValue(sen);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const tick = (): void => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      setValue(Math.round(sen * p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sen, ms]);
  return sen === null || sen === undefined ? null : formatRM(value);
}

export type ReceiptStrings = {
  subtotal: string;
  total: string;
  deposit: string;
  autoTag: string;
  unpriced: string;
};

function LineRow({ line, i, strings }: { line: QuoteLine; i: number; strings: ReceiptStrings }): React.ReactElement {
  const amount = useCountUp(line.amount_sen);
  return (
    <li
      className="flex items-center justify-between gap-2 border-b border-dashed border-slate-200 py-2 text-sm"
      style={{ animation: 'brain-receipt-feed 220ms ease-out both', animationDelay: `${i * 180}ms` }}
    >
      <span className="flex min-w-0 items-center gap-2 text-slate-700">
        <span className="truncate">{line.name}</span>
        {line.origin === 'companion' ? (
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">{strings.autoTag}</span>
        ) : null}
      </span>
      <span className="tabular-nums font-medium text-slate-900">{amount ?? formatRM(line.amount_sen)}</span>
    </li>
  );
}

function TotalsRow({ label, sen, ms, strong }: { label: string; sen: number; ms: number; strong?: boolean }): React.ReactElement {
  const amount = useCountUp(sen, ms);
  return (
    <li className={`flex items-center justify-between gap-2 py-1.5 text-sm ${strong ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{amount ?? formatRM(sen)}</span>
    </li>
  );
}

export function Receipt({
  lines,
  unpriced,
  totals,
  strings,
}: {
  lines: QuoteLine[];
  unpriced: UnpricedLine[];
  totals: QuoteTotals | null;
  strings: ReceiptStrings;
}): React.ReactElement {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <ul>
        {lines.map((line, i) => (
          <LineRow key={line.key} line={line} i={i} strings={strings} />
        ))}
        {unpriced.map((u) => (
          <li key={`unpriced-${u.spec_line_id}`} className="flex items-center justify-between gap-2 border-b border-dashed border-red-200 py-2 text-sm text-red-600">
            <span className="truncate">{u.free_text}</span>
            <span className="text-xs">{strings.unpriced}</span>
          </li>
        ))}
      </ul>
      {totals ? (
        <ul className="mt-2 border-t border-slate-300 pt-2">
          <TotalsRow label={strings.subtotal} sen={totals.subtotal_sen} ms={500} />
          {totals.tax_lines.map((t) => (
            <TotalsRow key={t.label} label={t.label} sen={t.tax_sen} ms={500} />
          ))}
          <TotalsRow label={strings.total} sen={totals.total_sen} ms={500} strong />
          <TotalsRow label={strings.deposit} sen={totals.deposit_required_sen} ms={500} />
        </ul>
      ) : null}
    </div>
  );
}
