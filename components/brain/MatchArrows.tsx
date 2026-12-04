/**
 * components/brain/MatchArrows.tsx — stage 4 Match (TECH §9.1): one connector
 * per line chip animating to a catalogue pill ("big concert sound → Line
 * array package · tier C"). Arrow slides in 150 ms each.
 */

'use client';

import { ArrowRight } from 'lucide-react';

export type MatchArrow = {
  lineId: string;
  freeText: string;
  itemName: string | null;
  confidence: number;
};

export function MatchArrows({ arrows }: { arrows: MatchArrow[] }): React.ReactElement {
  return (
    <ul className="space-y-1.5">
      {arrows.map((a, i) => (
        <li
          key={a.lineId}
          className="flex flex-wrap items-center gap-2 text-sm"
          style={{ animation: 'brain-arrow-in 180ms ease-out both', animationDelay: `${i * 150}ms` }}
        >
          <span className="text-slate-600">{a.freeText}</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${a.itemName ? 'bg-teal-50 text-teal-800' : 'bg-red-50 text-red-700'}`}>
            {a.itemName ?? '?'}
          </span>
        </li>
      ))}
    </ul>
  );
}
