/**
 * components/console/MarginCard.tsx — margin guardrail card (TECH §5.7,
 * §8.3, B81). Margin %, floor, and the uncharged-overtime sentence from
 * the engine's MarginReport (T14: "8.8% … about RM480.00"). Warnings are
 * NON-blocking — they inform the approve decision, never disable it.
 * Money right-aligned tabular via formatRM only.
 */

import { TrendingDown, TrendingUp } from 'lucide-react';
import type { MarginReport } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';
import type { Dict } from '@/lib/i18n';

export function MarginCard({ margin, strings }: { margin: MarginReport | null; strings: Dict['marginCard'] }): React.ReactElement | null {
  if (!margin) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.title}</h3>
        <p className="text-sm text-slate-500">{strings.noMarginData}</p>
      </div>
    );
  }

  const pct = (margin.margin_bps / 100).toFixed(1);
  const floorPct = (margin.floor_bps / 100).toFixed(1);
  const below = margin.below_floor;

  return (
    <div className={`rounded-xl border p-4 ${below ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
      <div className="mb-2 flex items-center gap-2">
        {below ? <TrendingDown className="h-4 w-4 text-amber-600" aria-hidden /> : <TrendingUp className="h-4 w-4 text-emerald-600" aria-hidden />}
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.title}</h3>
      </div>
      <div className="flex justify-between tabular-nums">
        <span className="text-sm text-slate-600">{pct}%</span>
        <span className="text-right text-sm text-slate-400">
          {strings.floor} {floorPct}%
        </span>
      </div>
      {below && margin.message ? (
        <p className="mt-2 text-sm text-amber-800">{margin.message}</p>
      ) : null}
      {margin.uncharged_ot ? (
        <p className="mt-2 text-sm text-slate-600">
          {strings.otUncharged} ({margin.uncharged_ot.crew_hours} {strings.crewHours}, {strings.about}{' '}
          {formatRM(margin.uncharged_ot.est_cost_sen)}).
        </p>
      ) : null}
    </div>
  );
}
