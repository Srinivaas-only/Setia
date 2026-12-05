/**
 * app/console/ratecard/page.tsx — rate card + rules editor (TECH §8.6, B57).
 * Server component: loads the workspace's rate cards (active + draft) with
 * items + rules, hands them to the client editor (browser Supabase client,
 * RLS owner/manager write). Money RM→sen conversion happens client-side via
 * parseRMInput — DB stays integer sen.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getDict } from '@/lib/i18n';
import { RatecardEditor } from '@/components/ratecard/RatecardEditor';
import { ImportUpload } from '@/components/ratecard/ImportUpload';
import { publicEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

export type ItemRow = {
  id: string;
  code: string;
  name: string;
  category: string;
  unit_type: string;
  unit_label: string;
  rate_sen: number;
  cost_sen: number | null;
  tier_basis: string | null;
  aliases: string[] | null;
  is_package: boolean;
  rehearsal_applicable: boolean;
  ot_eligible: boolean;
  sort_order: number;
  active: boolean;
};

export type RuleRow = {
  id: string;
  kind: string;
  name: string;
  params: Record<string, unknown>;
  active: boolean;
};

export type CardRow = {
  id: string;
  name: string;
  version: number;
  is_active: boolean;
};

async function loadWorkspace(): Promise<{ workspaceId: string | null; cards: CardRow[]; items: ItemRow[]; rules: RuleRow[] }> {
  const cookieStore = await cookies();
  const supabase = createServerClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        // server component — no cookie writes
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { workspaceId: null, cards: [], items: [], rules: [] };

  const { data: memberships } = await supabase
    .from('memberships')
    .select('workspace_id')
    .eq('user_id', user.id).order('created_at', { ascending: true });
  const wsId = ((memberships ?? []) as { workspace_id: string }[])[0]?.workspace_id ?? null;
  if (!wsId) return { workspaceId: null, cards: [], items: [], rules: [] };

  const { data: cards } = await supabase
    .from('rate_cards')
    .select('id, name, version, is_active')
    .eq('workspace_id', wsId)
    .order('version', { ascending: false });
  const cardRows = (cards ?? []) as CardRow[];

  // items + rules for BOTH the active card and the newest draft
  const interesting = cardRows.filter((c, i) => c.is_active || i === 0);
  const cardIds = interesting.map((c) => c.id);
  const { data: items } = cardIds.length
    ? await supabase
        .from('rate_items')
        .select('rate_card_id, code, name, category, unit_type, unit_label, rate_sen, cost_sen, tier_basis, aliases, is_package, rehearsal_applicable, ot_eligible, sort_order, active')
        .in('rate_card_id', cardIds)
        .order('sort_order')
    : { data: [] };
  const { data: rules } = cardIds.length
    ? await supabase.from('rules').select('rate_card_id, kind, name, params, active').in('rate_card_id', cardIds)
    : { data: [] };

  type ItemWithCard = Omit<ItemRow, 'id'> & { rate_card_id: string };
  type RuleWithCard = Omit<RuleRow, 'id'> & { rate_card_id: string };

  return {
    workspaceId: wsId,
    cards: cardRows,
    items: ((items ?? []) as ItemWithCard[]).map((r) => ({ ...r, id: `${r.rate_card_id}:${r.code}` })),
    rules: ((rules ?? []) as RuleWithCard[]).map((r) => ({ ...r, id: `${r.rate_card_id}:${r.kind}` })),
  };
}

export default async function RatecardPage(): Promise<React.ReactElement> {
  const t = await getDict();
  const { workspaceId, cards, items, rules } = await loadWorkspace();

  if (!workspaceId) {
    return <p className="rounded-xl border border-dashed p-8 text-center text-slate-500">{t.errors.generic}</p>;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">{t.nav.ratecard}</h1>
      <ImportUpload workspaceId={workspaceId} strings={t.ratecardImport} />
      <RatecardEditor workspaceId={workspaceId} cards={cards} items={items} rules={rules} />
    </div>
  );
}
