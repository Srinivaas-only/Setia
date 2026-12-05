/**
 * app/console/page.tsx — inbox (TECH §8.3, B46).
 * Server component: loads the user's workspaces + jobs (cookie client,
 * RLS-bound), renders InboxList + NewNoteSheet.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { InboxList, type InboxJob } from '@/components/console/InboxList';
import { NewNoteSheet } from '@/components/console/NewNoteSheet';
import { getDict } from '@/lib/i18n';
import { publicEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

async function loadInbox(): Promise<{ workspaceId: string | null; jobs: InboxJob[] }> {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    publicEnv().NEXT_PUBLIC_SUPABASE_URL,
    publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll() {
          // server component — no cookie writes
        },
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { workspaceId: null, jobs: [] };

  const { data: memberships } = await supabase
    .from('memberships')
    .select('workspace_id, workspaces(slug, name)')
    .eq('user_id', user.id).order('created_at', { ascending: true });
  const wsIds = ((memberships ?? []) as { workspace_id: string }[]).map((m) => m.workspace_id);
  if (wsIds.length === 0) return { workspaceId: null, jobs: [] };

  const { data: jobs } = await supabase
    .from('jobs')
    .select('id, title, status, event_start, updated_at, approved_version_id, current_version_id')
    .in('workspace_id', wsIds)
    .order('updated_at', { ascending: false })
    .limit(50);
  const rows = (jobs ?? []) as { id: string; title: string; status: string; event_start: string | null; updated_at: string; approved_version_id: string | null; current_version_id: string | null }[];

  // totals from the current/approved version snapshot (admin client for jsonb)
  const { getAdminClient } = await import('@/lib/db/admin');
  const admin = getAdminClient();
  const versionIds = rows.map((r) => r.approved_version_id ?? r.current_version_id).filter((v): v is string => v !== null);
  const { data: versions } = versionIds.length
    ? await admin.from('quote_versions').select('id, total_sen, balance_due_sen').in('id', versionIds)
    : { data: [] };
  const totalsById = new Map(((versions ?? []) as { id: string; total_sen: number; balance_due_sen: number }[]).map((v) => [v.id, v]));

  const inbox: InboxJob[] = rows.map((r) => {
    const v = totalsById.get(r.approved_version_id ?? r.current_version_id ?? '');
    return {
      id: r.id,
      title: r.title,
      status: r.status,
      event_start: r.event_start,
      total_sen: v ? Number(v.total_sen) : null,
      balance_due_sen: v ? Number(v.balance_due_sen) : null,
      updated_at: r.updated_at,
    };
  });

  return { workspaceId: wsIds[0] ?? null, jobs: inbox };
}

export default async function ConsolePage(): Promise<React.ReactElement> {
  const t = await getDict();
  const { workspaceId, jobs } = await loadInbox();

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-slate-900">{t.nav.inbox}</h1>
      {workspaceId ? (
        <InboxList jobs={jobs} emptyHint={t.inbox.empty} />
      ) : (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-600">
          Akaun ini belum dipautkan kepada mana-mana syarikat. / This account is not linked to a company yet — ask your Setia admin to add your email.
        </p>
      )}
      {workspaceId ? <NewNoteSheet workspaceId={workspaceId} /> : null}
    </div>
  );
}
