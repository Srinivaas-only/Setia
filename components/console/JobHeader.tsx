/**
 * components/console/JobHeader.tsx — title, dates (show + rehearsal chips),
 * venue, pax, client label, status chip, VersionPicker, clash badge
 * (TECH §8.3, B47). Server component (no interactivity beyond the picker).
 */

import { CalendarDays, MapPin, Users } from 'lucide-react';
import { VersionPicker } from '@/components/quote/VersionPicker';
import { DeleteJobButton } from './DeleteJobButton';

const STATUS_STYLES: Record<string, string> = {
  needs_answer: 'bg-amber-100 text-amber-800',
  draft_ready: 'bg-blue-100 text-blue-800',
  approved: 'bg-emerald-100 text-emerald-800',
  change_pending: 'bg-purple-100 text-purple-800',
  sent: 'bg-slate-100 text-slate-700',
  accepted: 'bg-emerald-100 text-emerald-800',
  completed: 'bg-slate-100 text-slate-600',
  cancelled: 'bg-slate-100 text-slate-400',
  new: 'bg-slate-100 text-slate-600',
};

export type JobHeaderData = {
  id: string;
  title: string;
  status: string;
  showDates: string[];
  rehearsalDates: string[];
  venueLabel: string | null;
  pax: number | null;
  clientLabel: string | null;
  hasClash: boolean;
};

export type JobHeaderStrings = {
  status: Record<string, string>;
  pax: string;
  show: string;
  rehearsal: string;
  untitled: string;
  clashBadge: string;
  client: string;
};

export function JobHeader({
  job,
  versions,
  selectedVersion,
  onSelectVersion,
  strings,
  deleteStrings,
  canDelete,
}: {
  job: JobHeaderData;
  versions: { version: number; approved: boolean }[];
  selectedVersion: number;
  onSelectVersion: (version: number) => void;
  strings: JobHeaderStrings;
  deleteStrings: { confirm: string; cancel: string; label: string };
  canDelete?: boolean;
}): React.ReactElement {
  const statusLabel = strings.status[job.status] ?? job.status;

  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold text-slate-900">{job.title || strings.untitled}</h1>
        {canDelete ? (
          <DeleteJobButton jobId={job.id} jobTitle={job.title} confirmLabel={deleteStrings.confirm} cancelLabel={deleteStrings.cancel} deleteLabel={deleteStrings.label} />
        ) : null}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[job.status] ?? 'bg-slate-100 text-slate-600'}`}>
          {statusLabel}
        </span>
        {job.hasClash ? (
          <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700">
            {strings.clashBadge}
          </span>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
        {job.showDates.length > 0 ? (
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-4 w-4 text-slate-400" aria-hidden />
            {strings.show}: {job.showDates.join(', ')}
          </span>
        ) : null}
        {job.rehearsalDates.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">
            {strings.rehearsal}: {job.rehearsalDates.join(', ')}
          </span>
        ) : null}
        {job.venueLabel ? (
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-4 w-4 text-slate-400" aria-hidden />
            {job.venueLabel}
          </span>
        ) : null}
        {job.pax !== null ? (
          <span className="inline-flex items-center gap-1">
            <Users className="h-4 w-4 text-slate-400" aria-hidden />
            {job.pax.toLocaleString('en-US')} {strings.pax}
          </span>
        ) : null}
      </div>
      {job.clientLabel ? <div className="mt-1 text-sm text-slate-500">{strings.client}: {job.clientLabel}</div> : null}

      {versions.length > 0 ? (
        <div className="mt-3">
          <VersionPicker versions={versions} selected={selectedVersion} onSelect={onSelectVersion} />
        </div>
      ) : null}
    </div>
  );
}
