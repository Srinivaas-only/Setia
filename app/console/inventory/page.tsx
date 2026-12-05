/**
 * app/console/inventory/page.tsx — inventory + bookings calendar (TECH §8.7,
 * B58). Server component: inventory_items + allocations for the first
 * workspace; client table + month heat calendar. Money right-aligned
 * tabular numerals (sub-rent cost).
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getDict } from '@/lib/i18n';
import { InventoryTable } from '@/components/inventory/InventoryTable';
import { publicEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

export type InventoryViewRow = {
  code: string;
  name: string;
  unit_label: string;
  quantity_owned: number;
  subrent_cost_sen: number | null;
  subrent_label: string | null;
  tight_threshold_bps: number;
};

export type AllocationView = {
  inventory_code: string;
  quantity: number;
  start_date: string;
  end_date: string;
  booking_label: string;
  status: string;
};

async function loadInventory(): Promise<{ ws: { id: string; slug: string } | null; rows: InventoryViewRow[]; allocations: AllocationView[] }> {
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
  if (!user) return { ws: null, rows: [], allocations: [] };

  const { data: memberships } = await supabase.from('memberships').select('workspace_id, workspaces(slug, name)').eq('user_id', user.id).order('created_at', { ascending: true });
  const m = ((memberships ?? []) as unknown as { workspace_id: string; workspaces: { slug: string } | null }[])[0];
  if (!m) return { ws: null, rows: [], allocations: [] };

  const { data: inv } = await supabase
    .from('inventory_items')
    .select('code, name, unit_label, quantity_owned, subrent_cost_sen, subrent_label, tight_threshold_bps')
    .eq('workspace_id', m.workspace_id)
    .eq('active', true)
    .order('code');
  const rows = (inv ?? []) as InventoryViewRow[];

  // allocations joined via bookings (inventory_item_id → code)
  const { data: allocRows } = await supabase
    .from('allocations')
    .select('inventory_item_id, quantity, start_date, end_date, bookings(label, status)')
    .eq('workspace_id', m.workspace_id);
  const { data: invIds } = await supabase.from('inventory_items').select('id, code').eq('workspace_id', m.workspace_id);
  const codeById = new Map(((invIds ?? []) as { id: string; code: string }[]).map((r) => [r.id, r.code]));
  const allocations = ((allocRows ?? []) as unknown as {
    inventory_item_id: string;
    quantity: number;
    start_date: string;
    end_date: string;
    bookings: { label: string | null; status: string | null } | null;
  }[]).map((r) => ({
    inventory_code: codeById.get(r.inventory_item_id) ?? '',
    quantity: r.quantity,
    start_date: r.start_date,
    end_date: r.end_date,
    booking_label: r.bookings?.label ?? '',
    status: r.bookings?.status ?? 'tentative',
  }));

  return { ws: { id: m.workspace_id, slug: (m.workspaces as { slug: string } | null)?.slug ?? '' }, rows, allocations };
}

export default async function InventoryPage(): Promise<React.ReactElement> {
  const t = await getDict();
  const { ws, rows, allocations } = await loadInventory();

  if (!ws) {
    return <p className="rounded-xl border border-dashed p-8 text-center text-slate-500">{t.errors.generic}</p>;
  }

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-slate-900">{t.nav.inventory}</h1>
      <InventoryTable rows={rows} allocations={allocations} />
    </div>
  );
}
