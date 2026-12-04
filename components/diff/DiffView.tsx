/**
 * components/diff/DiffView.tsx — before/after change-order diff (TECH §8.4,
 * B55). Split columns desktop / stacked mobile. Header "v1 (approved …) →
 * v2 (draft)". Sections: Lines (removed red strike, added green, changed
 * amber old→new), TotalsDelta, Dates, Gear, Crew, new clashes. Lines slide
 * in 60 ms staggered; totals count from before to after over 600 ms.
 * Engine diffQuotes computes; this renders. Money right-aligned tabular.
 */

'use client';

import { ArrowRight, ArrowUp, ArrowDown } from 'lucide-react';
import type { QuoteDiff, LineDelta } from '@/lib/engine/diff';
import type { JobSpec } from '@/lib/domain/jobspec';
import { DiffLine } from './DiffLine';
import { TotalsDelta } from './TotalsDelta';

export type DiffViewStrings = {
  lines: string;
  totals: string;
  dates: string;
  gear: string;
  crew: string;
  show: string;
  rehearsal: string;
  unchanged: string;
  personDays: string;
  newClashes: string;
};

const CHANGE_STYLES: Record<LineDelta['change'], string> = {
  removed: 'bg-red-50 border-red-200',
  added: 'bg-emerald-50 border-emerald-200',
  changed: 'bg-amber-50 border-amber-200',
};

function FieldRow({ label, before, after }: { label: string; before: string; after: string }): React.ReactElement {
  return (
    <div className="flex items-center justify-between gap-2 py-1 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="flex items-center gap-2 tabular-nums">
        <span className="text-slate-400 line-through">{before}</span>
        <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />
        <span className="font-medium text-slate-900">{after}</span>
      </span>
    </div>
  );
}

export function DeltaIcon({ delta }: { delta: number }): React.ReactNode {
  if (delta > 0) return <ArrowUp className="h-3.5 w-3.5 text-emerald-600" aria-hidden />;
  if (delta < 0) return <ArrowDown className="h-3.5 w-3.5 text-red-600" aria-hidden />;
  return null;
}

export function DiffView({
  diff,
  fromVersion,
  toVersion,
  fromLabel,
  toLabel,
  strings,
}: {
  diff: QuoteDiff;
  fromVersion: number;
  toVersion: number;
  fromLabel: string;
  toLabel: string;
  beforeSpec: JobSpec;
  afterSpec: JobSpec;
  strings: DiffViewStrings;
}): React.ReactElement {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700">
          v{fromVersion} {fromLabel}
        </span>
        <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden />
        <span className="rounded-full bg-slate-900 px-3 py-1 font-medium text-white">
          v{toVersion} {toLabel}
        </span>
      </header>

      {/* Lines */}
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.lines}</h3>
        {diff.lines.length === 0 ? (
          <p className="text-sm text-slate-500">{strings.unchanged}</p>
        ) : (
          <ul className="space-y-1.5">
            {diff.lines.map((l, i) => (
              <li
                key={l.key}
                className={`rounded-lg border p-3 ${CHANGE_STYLES[l.change]}`}
                style={{ animation: 'brain-receipt-feed 200ms ease-out both', animationDelay: `${i * 60}ms` }}
              >
                <DiffLine line={l} />
              </li>
            ))}
          </ul>
        )}
        {diff.unchanged_count > 0 ? (
          <p className="mt-2 text-xs text-slate-500">+ {diff.unchanged_count} {strings.unchanged}</p>
        ) : null}
      </section>

      {/* Totals */}
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.totals}</h3>
        <TotalsDelta totals={diff.totals} />
      </section>

      {/* Dates */}
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.dates}</h3>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <FieldRow
            label={strings.show}
            before={diff.dates.show_before.join(', ') || '—'}
            after={diff.dates.show_after.join(', ') || '—'}
          />
          {diff.dates.rehearsal_before.length > 0 || diff.dates.rehearsal_after.length > 0 ? (
            <FieldRow
              label={strings.rehearsal}
              before={diff.dates.rehearsal_before.join(', ') || '—'}
              after={diff.dates.rehearsal_after.join(', ') || '—'}
            />
          ) : null}
        </div>
        <p className="mt-2 text-sm text-slate-600">{diff.summary}</p>
      </section>

      {/* Gear */}
      {diff.gear.length > 0 ? (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.gear}</h3>
          <ul className="rounded-lg border border-slate-200 bg-white p-3">
            {diff.gear.map((g) => (
              <li key={g.code} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="text-slate-700">{g.name}</span>
                <span className="flex items-center gap-1.5 tabular-nums font-medium">
                  <DeltaIcon delta={g.delta} />
                  <span className={g.delta > 0 ? 'text-emerald-700' : g.delta < 0 ? 'text-red-700' : 'text-slate-500'}>
                    {g.delta > 0 ? '+' : ''}{g.delta}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Crew */}
      {diff.crew.length > 0 ? (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.crew}</h3>
          <ul className="rounded-lg border border-slate-200 bg-white p-3">
            {diff.crew.map((c) => (
              <li key={c.code} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="text-slate-700">{c.name}</span>
                <span className="flex items-center gap-1.5 tabular-nums font-medium">
                  <DeltaIcon delta={c.delta} />
                  <span className={c.delta > 0 ? 'text-emerald-700' : c.delta < 0 ? 'text-red-700' : 'text-slate-500'}>
                    {c.before_person_days} → {c.after_person_days} {strings.personDays}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* New clashes */}
      {diff.capacity_new_clashes.length > 0 ? (
        <section className="rounded-lg border border-red-200 bg-red-50 p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-red-600">{strings.newClashes}</h3>
          <p className="mt-1 text-sm text-red-700">{diff.capacity_new_clashes.join(', ')}</p>
        </section>
      ) : null}
    </div>
  );
}
