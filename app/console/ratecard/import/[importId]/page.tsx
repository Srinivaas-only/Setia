/**
 * app/console/ratecard/import/[importId]/page.tsx — ImportReview page
 * (TECH §8.6, B78). Loads the persisted proposal for the signed-in
 * member's workspace and renders the review/confirm flow.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { notFound } from 'next/navigation';
import { publicEnv } from '@/lib/env';
import { getDict } from '@/lib/i18n';
import { getAdminClient } from '@/lib/db/admin';
import type { ImportProposal } from '@/lib/ai/ratecard-import';
import { ImportReview } from '@/components/ratecard/ImportReview';

export const dynamic = 'force-dynamic';

export default async function ImportReviewPage({ params }: { params: Promise<{ importId: string }> }): Promise<React.ReactElement> {
  const { importId } = await params;
  const t = await getDict();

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
  if (!user) notFound();

  const { data: memberships } = await supabase.from('memberships').select('workspace_id').eq('user_id', user.id).order('created_at', { ascending: true });
  const wsId = ((memberships ?? []) as { workspace_id: string }[])[0]?.workspace_id;
  if (!wsId) notFound();

  const db = getAdminClient();
  const { data: imp } = await db
    .from('ratecard_imports')
    .select('status, proposed, workspace_id')
    .eq('id', importId)
    .maybeSingle();
  if (!imp || (imp as { workspace_id: string }).workspace_id !== wsId) notFound();
  const row = imp as { status: string; proposed: ImportProposal | null };

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-4 text-xl font-bold text-slate-900">{t.ratecardImport.title}</h1>
      {row.proposed ? (
        <ImportReview workspaceId={wsId} importId={importId} proposal={row.proposed} strings={t.ratecardImport} initialStatus={row.status} />
      ) : (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">{t.ratecardImport.noItems}</p>
      )}
    </div>
  );
}
