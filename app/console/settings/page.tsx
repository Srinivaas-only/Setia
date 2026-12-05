/**
 * app/console/settings/page.tsx — Settings (TECH §8.8, B58). Server loads
 * workspace + memberships + last runs; client SettingsEditor handles brand
 * fields, tone, Telegram link (code/QR via /api/workspaces/[id]/telegram-code),
 * members, baseline minutes, and the Danger zone (typed slug →
 * DELETE /api/workspaces/[id]).
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getDict } from '@/lib/i18n';
import { SettingsEditor } from '@/components/console/SettingsEditor';
import { publicEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

export type WorkspaceView = {
  id: string;
  slug: string;
  name: string;
  brand: Record<string, unknown>;
  tone: Record<string, unknown>;
  config: Record<string, unknown>;
  is_demo: boolean;
};

export type MemberView = { email: string; role: string; is_team: boolean };

export type RunView = { id: string; status: string; created_at: string };

async function loadSettings(): Promise<{ ws: WorkspaceView | null; members: MemberView[]; runs: RunView[] }> {
  const cookieStore = await cookies();
  const supabase = createServerClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        // server component
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ws: null, members: [], runs: [] };

  const { data: memberships } = await supabase.from('memberships').select('workspace_id, role').eq('user_id', user.id).order('created_at', { ascending: true });
  const wsId = ((memberships ?? []) as { workspace_id: string; role: string }[])[0]?.workspace_id;
  if (!wsId) return { ws: null, members: [], runs: [] };

  // workspace row via admin client (jsonb brand/tone/config read)
  const { getAdminClient } = await import('@/lib/db/admin');
  const admin = getAdminClient();
  const { data: ws } = await admin
    .from('workspaces')
    .select('id, slug, name, brand, tone, config, is_demo')
    .eq('id', wsId)
    .maybeSingle();

  const { data: memberRows } = await admin.from('memberships').select('user_id, role, is_team').eq('workspace_id', wsId);
  const members = await Promise.all(
    ((memberRows ?? []) as { user_id: string; role: string; is_team: boolean }[]).map(async (m) => {
      const { data: u } = await admin.auth.admin.getUserById(m.user_id);
      return { email: u.user?.email ?? '(unknown)', role: m.role, is_team: m.is_team };
    }),
  );

  const { data: runRows } = await supabase
    .from('pipeline_runs')
    .select('id, status, created_at')
    .eq('workspace_id', wsId)
    .order('created_at', { ascending: false })
    .limit(20);

  return {
    ws: (ws ?? null) as WorkspaceView | null,
    members,
    runs: (runRows ?? []) as RunView[],
  };
}

export default async function SettingsPage(): Promise<React.ReactElement> {
  const t = await getDict();
  const { ws, members, runs } = await loadSettings();

  if (!ws) {
    return <p className="rounded-xl border border-dashed p-8 text-center text-slate-500">{t.errors.generic}</p>;
  }

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-slate-900">{t.nav.settings}</h1>
      <SettingsEditor ws={ws} members={members} runs={runs} />
    </div>
  );
}
