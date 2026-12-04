/**
 * components/quote/TotalsBlock.tsx — totals receipt (TECH §8.3, B47):
 * subtotal, discounts, SST (one row per tax_lines entry; hidden when not
 * registered), total, deposit required, paid, Balance due before load-out.
 * Money right-aligned tabular numerals via formatRM only.
 */

import type { QuoteTotals } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';

export type TotalsBlockStrings = {
  subtotal: string;
  discount: string;
  total: string;
  deposit: string;
  balanceDue: string;
  paid: string;
};

export function TotalsBlock({
  totals,
  strings,
}: {
  totals: QuoteTotals;
  strings: TotalsBlockStrings;
}): React.ReactElement {
  return (
    <div className="ml-auto w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4">
      <table className="w-full text-sm">
        <tbody>
          <tr>
            <td className="py-1.5 text-slate-600">{strings.subtotal}</td>
            <td className="py-1.5 text-right tabular-nums text-slate-900">{formatRM(totals.subtotal_sen)}</td>
          </tr>
          {totals.discount_total_sen > 0 ? (
            <tr>
              <td className="py-1.5 text-slate-600">{strings.discount}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-500">−{formatRM(totals.discount_total_sen)}</td>
            </tr>
          ) : null}
          {totals.sst_registered
            ? totals.tax_lines.map((t) => (
                <tr key={t.label}>
                  <td className="py-1.5 text-slate-600">{t.label}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-900">{formatRM(t.tax_sen)}</td>
                </tr>
              ))
            : null}
          <tr className="border-t border-slate-200">
            <td className="py-2 font-medium text-slate-800">{strings.total}</td>
            <td className="py-2 text-right font-semibold tabular-nums text-slate-900">{formatRM(totals.total_sen)}</td>
          </tr>
          <tr>
            <td className="py-1.5 text-slate-600">{strings.deposit}</td>
            <td className="py-1.5 text-right tabular-nums text-slate-900">{formatRM(totals.deposit_required_sen)}</td>
          </tr>
          <tr>
            <td className="py-1.5 text-slate-600">{strings.paid}</td>
            <td className="py-1.5 text-right tabular-nums text-slate-900">{formatRM(totals.amount_paid_sen)}</td>
          </tr>
          <tr className="border-t border-slate-200">
            <td className="py-2 font-medium text-slate-800">{strings.balanceDue}</td>
            <td className="py-2 text-right font-semibold tabular-nums text-slate-900">{formatRM(totals.balance_due_sen)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
