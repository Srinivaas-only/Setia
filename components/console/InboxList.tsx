/**
 * components/console/InboxList.tsx — inbox rows with status chips + tabs
 * (TECH §8.3, B46). Client component: realtime subscription on `jobs`
 * triggers a refresh (rows come from the server component; live updates
 * re-fetch via router.refresh()).
 */

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatRM } from '@/lib/engine/money';

export type InboxJob = {
  id: string;
  title: string;
  status: string;
  event_start: string | null;
  total_sen: number | null;
  balance_due_sen: number | null;
  updated_at: string;
};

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

const STATUS_LABELS: Record<string, string> = {
  needs_answer: 'Needs answer',
  draft_ready: 'Draft ready',
  approved: 'Approved',
  change_pending: 'Change pending',
};

type Tab = 'all' | 'needsMe' | 'upcoming' | 'done';

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'needsMe', label: 'Needs me' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'done', label: 'Done' },
];

function minutesAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

export function InboxList({ jobs, emptyHint }: { jobs: InboxJob[]; emptyHint: string }): React.ReactElement {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('all');

  // Supabase Realtime on jobs → refresh the server component
  useEffect(() => {
    let unsub: (() => void) | undefined;
    import('@supabase/ssr').then(({ createBrowserClient }) => {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321';
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_placeholder';
      const supabase = createBrowserClient(url, key);
      const channel = supabase
        .channel('inbox-jobs')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'jobs' }, () => {
          router.refresh();
        })
        .subscribe();
      unsub = () => {
        void supabase.removeChannel(channel);
      };
    });
    return () => unsub?.();
  }, [router]);

  const filtered = jobs.filter((j) => {
    switch (tab) {
      case 'needsMe': return j.status === 'needs_answer';
      case 'upcoming': return j.status === 'new' || j.status === 'draft_ready' || j.status === 'needs_answer';
      case 'done': return j.status === 'approved' || j.status === 'accepted' || j.status === 'completed';
      default: return true;
    }
  });

  if (jobs.length === 0) {
    return <p className="rounded-xl border border-dashed p-8 text-center text-slate-500">{emptyHint}</p>;
  }

  return (
    <div>
      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-4 py-1.5 text-sm ${tab === t.key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-slate-200 rounded-xl border bg-white">
        {filtered.map((job) => (
          <li key={job.id}>
            <Link href={`/console/jobs/${job.id}`} className="flex items-center justify-between gap-4 p-4 hover:bg-slate-50">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-slate-900">{job.title}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[job.status] ?? 'bg-slate-100 text-slate-600'}`}>
                    {STATUS_LABELS[job.status] ?? job.status}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {job.event_start ?? '—'} · {minutesAgo(job.updated_at)}
                </div>
              </div>
              <div className="shrink-0 text-right">
                {job.total_sen !== null ? (
                  <div className="font-medium text-slate-900">{formatRM(job.total_sen)}</div>
                ) : null}
                {job.balance_due_sen !== null && job.balance_due_sen > 0 ? (
                  <div className="text-xs text-slate-500">Balance {formatRM(job.balance_due_sen)}</div>
                ) : null}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
