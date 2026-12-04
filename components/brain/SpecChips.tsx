/**
 * components/brain/SpecChips.tsx — stage 3 Understand (TECH §9.1): chips
 * pop in (scale 0.8→1, 120 ms stagger) — date, venue, pax, then one per
 * line. Low-confidence chips get a dashed border + "?". B66 adds ✓/✗
 * feedback marks on top of this component.
 */

'use client';

import { CalendarDays, Check, MapPin, Users, X } from 'lucide-react';

export type SpecChip = {
  field: string;
  label: string;
  lineId?: string;
  confidence: number;
  low: boolean;
};

export type FeedbackState = Record<string, boolean>;

/**
 * B66: ✓/✗ mark on a chip → POST /api/jobs/:id/feedback. The parent owns
 * the jobId/versionId and the POST; this component only reports toggles.
 */
function FeedbackToggle({
  fieldPath,
  state,
  onToggle,
}: {
  fieldPath: string;
  state: boolean | undefined;
  onToggle: (fieldPath: string, correct: boolean) => void;
}): React.ReactElement {
  return (
    <span className="ml-1 inline-flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        aria-label={`Correct: ${fieldPath}`}
        onClick={() => onToggle(fieldPath, state !== true)}
        className={`rounded p-0.5 ${state === true ? 'bg-emerald-500 text-white' : 'text-slate-300 hover:bg-emerald-50 hover:text-emerald-600'}`}
      >
        <Check className="h-3 w-3" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Wrong: ${fieldPath}`}
        onClick={() => onToggle(fieldPath, state !== false ? false : true)}
        className={`rounded p-0.5 ${state === false ? 'bg-red-500 text-white' : 'text-slate-300 hover:bg-red-50 hover:text-red-600'}`}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </span>
  );
}

function ChipIcon({ field }: { field: string }): React.ReactNode {
  if (field === 'show_dates') return <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  if (field === 'venue') return <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  if (field === 'pax') return <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden />;
  return null;
}

export function SpecChips({
  chips,
  feedback,
  onToggleFeedback,
}: {
  chips: SpecChip[];
  feedback?: FeedbackState;
  onToggleFeedback?: (fieldPath: string, correct: boolean) => void;
}): React.ReactElement {
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((c, i) => {
        const fieldPath = c.lineId ? `lines[${c.lineId}]` : c.field;
        return (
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
            {onToggleFeedback ? (
              <FeedbackToggle fieldPath={fieldPath} state={feedback?.[fieldPath]} onToggle={onToggleFeedback} />
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
