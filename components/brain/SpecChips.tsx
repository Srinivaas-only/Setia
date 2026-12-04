/**
 * components/brain/SpecChips.tsx — stage 3 Understand (TECH §9.1): chips
 * pop in (scale 0.8→1, 120 ms stagger) — date, venue, pax, then one per
 * line. Low-confidence chips get a dashed border + "?". B66 adds ✓/✗
 * feedback marks on top of this component.
 */

'use client';

import { CalendarDays, MapPin, Users } from 'lucide-react';

export type SpecChip = {
  field: string;
  label: string;
  lineId?: string;
  confidence: number;
  low: boolean;
};

function ChipIcon({ field }: { field: string }): React.ReactNode {
  if (field === 'show_dates') return <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  if (field === 'venue') return <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  if (field === 'pax') return <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  return null;
}

export function SpecChips({ chips }: { chips: SpecChip[] }): React.ReactElement {
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((c, i) => (
        <span
          key={`${c.field}-${c.lineId ?? c.label}-${i}`}
          className={`inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 ${
            c.low ? 'border border-dashed border-slate-400 bg-white' : ''
          }`}
          style={{ animation: 'brain-chip-pop 200ms ease-out both', animationDelay: `${i * 120}ms` }}
        >
          <ChipIcon field={c.field} />
          {c.label}
          {c.low ? <span aria-label="low confidence" className="text-slate-400">?</span> : null}
        </span>
      ))}
    </div>
  );
}
