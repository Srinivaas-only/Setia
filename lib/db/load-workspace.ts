/**
 * lib/db/load-workspace.ts — loads rate-card / rules / inventory / booking
 * rows from the DB and maps them to the ENGINE's Catalogue / RuleSet types
 * (TECH §2 lib/db, B36).
 *
 * The pure mapping (rows → engine objects) is exported separately so it is
 * unit-testable with fake rows (no DB required); the async DB loader wraps
 * it and is exercised by integration tests / CI with `supabase start`.
 *
 * Money rule: DB rows carry `rate_sen` / `cost_sen` bigint → number (sen).
 * No float money ever crosses this boundary.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Catalogue, RuleSet } from '@/lib/engine/types';
import { getAdminClient } from './admin';

// ---------------------------------------------------------------------------
// Row types (subset of columns per migration 0001)

export type RateItemRow = {
  code: string;
  name: string;
  category: string;
  unit_type: 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour';
  unit_label: string;
  rate_sen: number;
  cost_sen: number | null;
  tier_basis: 'quantity' | 'pax' | 'days' | null;
  aliases: string[] | null;
  is_package: boolean;
  presets: Catalogue['items'][string]['presets'] | null;
  companions: Catalogue['items'][string]['companions'] | null;
  rehearsal_applicable: boolean;
  ot_eligible: boolean;
  sort_order: number;
};

export type TierRow = {
  rate_item_code: string;
  tier_label: string;
  min_value: number;
  max_value: number | null;
  rate_sen: number;
  cost_sen: number | null;
};

export type RuleRow = {
  kind: string;
  name: string;
  params: Record<string, unknown>;
};

export type InventoryRow = {
  code: string;
  name: string;
  unit_label: string;
  quantity_owned: number;
  subrent_cost_sen: number | null;
  subrent_label: string | null;
  tight_threshold_bps: number;
};

export type InventoryLinkRow = {
  rate_item_code: string;
  inventory_code: string;
  basis: 'quantity' | 'pax' | 'fixed';
  qty_per: number;
};

export type WorkspaceRow = {
  id: string;
  slug: string;
  name: string;
  vertical: string;
  config: Record<string, unknown> | null;
};

export type AllocationRow = {
  inventory_code: string;
  quantity: number;
  start_date: string;
  end_date: string;
  booking_label: string;
  status: 'tentative' | 'confirmed';
};

export type WorkspaceData = {
  workspace: WorkspaceRow;
  rateCardId: string | null;
  catalogue: Catalogue;
  rules: RuleSet;
  inventory: InventoryRow[];
  allocations: AllocationRow[];
};

// ---------------------------------------------------------------------------
// Pure mapping

type ConfigShape = {
  categories?: { key: string; label?: string; label_ms?: string; order: number; gear_list?: boolean; crew_list?: boolean }[];
  [key: string]: unknown;
};

/** Rate-card rows → engine Catalogue (with category metadata from config). */
export function rowsToCatalogue(
  workspace: WorkspaceRow,
  items: RateItemRow[],
  tiers: TierRow[],
  links: InventoryLinkRow[],
): Catalogue {
  const config = (workspace.config ?? {}) as ConfigShape;
  const categories = config.categories ?? [];

  const categoryOrder: Record<string, number> = {};
  const categoryLabels: Record<string, string> = {};
  const gearCategories: string[] = [];
  const crewCategories: string[] = [];
  for (const c of categories) {
    categoryOrder[c.key] = c.order;
    categoryLabels[c.key] = c.label ?? c.key;
    if (c.crew_list) crewCategories.push(c.key);
    else gearCategories.push(c.key);
  }
  // unseen categories get appended order
  for (const it of items) {
    if (!(it.category in categoryOrder)) {
      const order = Object.keys(categoryOrder).length + 1;
      categoryOrder[it.category] = order;
      categoryLabels[it.category] = it.category;
      if (it.category === 'crew' || it.category === 'service') crewCategories.push(it.category);
      else gearCategories.push(it.category);
    }
  }

  const tiersByCode = new Map<string, TierRow[]>();
  for (const t of tiers) {
    const list = tiersByCode.get(t.rate_item_code) ?? [];
    list.push(t);
    tiersByCode.set(t.rate_item_code, list);
  }
  const linksByCode = new Map<string, InventoryLinkRow[]>();
  for (const l of links) {
    const list = linksByCode.get(l.rate_item_code) ?? [];
    list.push(l);
    linksByCode.set(l.rate_item_code, list);
  }

  const catalogueItems: Catalogue['items'] = {};
  for (const it of items) {
    catalogueItems[it.code] = {
      code: it.code,
      name: it.name,
      category: it.category,
      unit_type: it.unit_type,
      unit_label: it.unit_label,
      rate_sen: Number(it.rate_sen),
      cost_sen: it.cost_sen === null ? null : Number(it.cost_sen),
      tier_basis: it.tier_basis,
      tiers: (tiersByCode.get(it.code) ?? [])
        .map((t) => ({
          label: t.tier_label,
          min: t.min_value,
          max: t.max_value,
          rate_sen: Number(t.rate_sen),
          cost_sen: t.cost_sen === null ? null : Number(t.cost_sen),
        }))
        .sort((a, b) => a.min - b.min),
      aliases: it.aliases ?? [],
      is_package: it.is_package,
      presets: it.presets ?? [],
      companions: it.companions ?? [],
      rehearsal_applicable: it.rehearsal_applicable,
      ot_eligible: it.ot_eligible,
      sort_order: it.sort_order,
      inventory: (linksByCode.get(it.code) ?? []).map((l) => ({
        inventory_code: l.inventory_code,
        basis: l.basis,
        qty_per: l.qty_per,
      })),
    };
  }

  return { items: catalogueItems, categoryOrder, categoryLabels, gearCategories, crewCategories };
}

/** Rule rows → engine RuleSet (params validated by lib/domain/rules-params). */
export function rowsToRules(rows: RuleRow[]): RuleSet {
  const find = (kind: string): Record<string, unknown> | null => {
    const r = rows.find((row) => row.kind === kind);
    return r ? r.params : null;
  };
  return {
    tax: (find('tax') ?? null) as RuleSet['tax'],
    deposit: (find('deposit') ?? null) as RuleSet['deposit'],
    multiDay: (find('multi_day_discount') ?? null) as RuleSet['multiDay'],
    rehearsal: (find('rehearsal_day') ?? null) as RuleSet['rehearsal'],
    minimum: (find('minimum_charge') ?? null) as RuleSet['minimum'],
    surcharges: rows.filter((r) => r.kind === 'surcharge').map((r) => r.params) as RuleSet['surcharges'],
    margin: (find('margin_guardrail') ?? null) as RuleSet['margin'],
    overtime: (find('overtime') ?? null) as RuleSet['overtime'],
  };
}

// ---------------------------------------------------------------------------
// DB loader (admin client — call only after assertMember / verified token)

export async function loadWorkspace(
  slug: string,
  client?: SupabaseClient,
  opts?: { excludeJobId?: string },
): Promise<WorkspaceData | null> {
  const db = client ?? getAdminClient();

  const { data: ws, error: wsErr } = await db.from('workspaces').select('*').eq('slug', slug).maybeSingle();
  if (wsErr || !ws) return null;
  const workspace = ws as WorkspaceRow;

  // active rate card
  const { data: rc, error: rcErr } = await db
    .from('rate_cards')
    .select('id, name, version')
    .eq('workspace_id', workspace.id)
    .eq('is_active', true)
    .maybeSingle();
  if (rcErr || !rc) {
    return { workspace, rateCardId: null, catalogue: rowsToCatalogue(workspace, [], [], []), rules: rowsToRules([]), inventory: [], allocations: [] };
  }
  const rateCardId = (rc as { id: string }).id;

  const { data: items, error: itemsErr } = await db
    .from('rate_items')
    .select('id, code, name, category, unit_type, unit_label, rate_sen, cost_sen, tier_basis, aliases, is_package, presets, companions, rehearsal_applicable, ot_eligible, sort_order')
    .eq('workspace_id', workspace.id)
    .eq('rate_card_id', rateCardId)
    .eq('active', true)
    .order('sort_order');
  if (itemsErr) throw new Error(`rate_items load failed: ${itemsErr.message}`);

  const itemRows = (items ?? []) as unknown as (RateItemRow & { id: string })[];
  const codeById = new Map(itemRows.map((i) => [i.id, i.code]));
  let tiers: unknown[] = [];
  if (itemRows.length > 0) {
    const { data, error: tiersErr } = await db
      .from('rate_item_tiers')
      .select('rate_item_id, tier_label, min_value, max_value, rate_sen, cost_sen')
      .eq('workspace_id', workspace.id)
      .in('rate_item_id', itemRows.map((i) => i.id));
    if (tiersErr) throw new Error(`rate_item_tiers load failed: ${tiersErr.message}`);
    tiers = data ?? [];
  }
  const tierRows: TierRow[] = tiers.map((t) => ({
    rate_item_code: codeById.get((t as { rate_item_id: string }).rate_item_id) ?? '',
    tier_label: (t as { tier_label: string }).tier_label,
    min_value: (t as { min_value: number }).min_value,
    max_value: (t as { max_value: number | null }).max_value,
    rate_sen: Number((t as { rate_sen: number }).rate_sen),
    cost_sen: (t as { cost_sen: number | null }).cost_sen === null ? null : Number((t as { cost_sen: number }).cost_sen),
  }));

  const { data: invRows, error: invErr } = await db
    .from('inventory_items')
    .select('id, code, name, unit_label, quantity_owned, subrent_cost_sen, subrent_label, tight_threshold_bps')
    .eq('workspace_id', workspace.id)
    .eq('active', true);
  if (invErr) throw new Error(`inventory_items load failed: ${invErr.message}`);
  const inventory: InventoryRow[] = (invRows ?? []).map((r) => ({
    code: (r as { code: string }).code,
    name: (r as { name: string }).name,
    unit_label: (r as { unit_label: string }).unit_label,
    quantity_owned: (r as { quantity_owned: number }).quantity_owned,
    subrent_cost_sen: (r as { subrent_cost_sen: number | null }).subrent_cost_sen === null ? null : Number((r as { subrent_cost_sen: number }).subrent_cost_sen),
    subrent_label: (r as { subrent_label: string | null }).subrent_label,
    tight_threshold_bps: (r as { tight_threshold_bps: number }).tight_threshold_bps,
  }));

  const { data: linkRows, error: linkErr } = await db
    .from('rate_item_inventory')
    .select('rate_item_id, inventory_item_id, basis, qty_per')
    .eq('workspace_id', workspace.id);
  if (linkErr) throw new Error(`rate_item_inventory load failed: ${linkErr.message}`);
  const invCodeById = new Map((invRows ?? []).map((r) => [(r as { id: string }).id, (r as { code: string }).code]));
  const links: InventoryLinkRow[] = [];
  for (const lr of linkRows ?? []) {
    const l = lr as { rate_item_id: string; inventory_item_id: string; basis: 'quantity' | 'pax' | 'fixed'; qty_per: number };
    const itemCode = codeById.get(l.rate_item_id);
    const invCode = invCodeById.get(l.inventory_item_id);
    if (itemCode && invCode) links.push({ rate_item_code: itemCode, inventory_code: invCode, basis: l.basis, qty_per: l.qty_per });
  }

  const { data: ruleRows, error: ruleErr } = await db
    .from('rules')
    .select('kind, name, params')
    .eq('workspace_id', workspace.id)
    .eq('rate_card_id', rateCardId)
    .eq('active', true);
  if (ruleErr) throw new Error(`rules load failed: ${ruleErr.message}`);
  const rules = rowsToRules((ruleRows ?? []) as RuleRow[]);

  // bookings + allocations (external + job-linked, non-released)
  const { data: bookingRows, error: bookErr } = await db
    .from('bookings')
    .select('id, job_id, label, start_date, end_date, status')
    .eq('workspace_id', workspace.id)
    .neq('status', 'released');
  if (bookErr) throw new Error(`bookings load failed: ${bookErr.message}`);
  const { data: allocRows, error: allocErr } = await db
    .from('allocations')
    .select('booking_id, inventory_item_id, quantity, start_date, end_date')
    .eq('workspace_id', workspace.id);
  if (allocErr) throw new Error(`allocations load failed: ${allocErr.message}`);
  const bookingById = new Map(
    (bookingRows ?? [])
      .map((b) => b as { id: string; job_id: string | null; label: string; status: 'tentative' | 'confirmed' })
      .filter((b) => !opts?.excludeJobId || b.job_id !== opts.excludeJobId)
      .map((b) => [b.id, b]),
  );
  const allocations: AllocationRow[] = [];
  for (const ar of allocRows ?? []) {
    const a = ar as { booking_id: string; inventory_item_id: string; quantity: number; start_date: string; end_date: string };
    const booking = bookingById.get(a.booking_id);
    const invCode = invCodeById.get(a.inventory_item_id);
    if (booking && invCode) {
      allocations.push({
        inventory_code: invCode,
        quantity: a.quantity,
        start_date: a.start_date,
        end_date: a.end_date,
        booking_label: booking.label,
        status: booking.status,
      });
    }
  }

  return {
    workspace,
    rateCardId,
    catalogue: rowsToCatalogue(workspace, itemRows, tierRows, links),
    rules,
    inventory,
    allocations,
  };
}
