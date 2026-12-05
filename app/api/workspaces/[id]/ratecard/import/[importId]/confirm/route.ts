/**
 * POST /api/workspaces/:id/ratecard/import/:importId/confirm — TECH
 * §7.11, B78. Owner/manager. Body { items: EditedItem[], inventory,
 * activate }. Creates a NEW rate_cards version (copy-on-write: rules rows
 * copied from the active card), inserts rate_items (+ tiers), activates
 * when requested (the one-active unique index flips), marks the import
 * 'confirmed', logs ratecard.imported. → 200 { rate_card_id, version,
 * item_count }. Money: rates arrive as integer sen; never floats.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const UnitType = z.enum(['per_day', 'per_unit', 'per_pax', 'flat', 'per_hour']);

const EditedItem = z.object({
  code: z.string().regex(/^[A-Z0-9-]{2,24}$/, 'code must match the DB check'),
  name: z.string().min(1).max(120),
  category: z.string().min(1).max(40),
  unit_type: UnitType,
  unit_label: z.string().min(1).max(20),
  rate_sen: z.number().int().min(0),
  cost_sen: z.number().int().min(0).nullable(),
  tiers: z.array(z.object({
    label: z.string().min(1).max(12),
    min: z.number().int().min(0),
    max: z.number().int().min(0).nullable(),
    rate_sen: z.number().int().min(0),
  })).max(10).default([]),
  aliases: z.array(z.string().max(60)).max(20).default([]),
});

const EditedInventory = z.object({
  code: z.string().min(1).max(24),
  name: z.string().min(1).max(120),
  quantity_owned: z.number().int().min(0),
});

const Body = z.object({
  items: z.array(EditedItem).min(1).max(500),
  inventory: z.array(EditedInventory).max(200).default([]),
  activate: z.boolean().default(false),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string; importId: string }> }): Promise<NextResponse> {
  try {
    const { id: workspaceId, importId } = await ctx.params;
    const membership = await assertMember(workspaceId, ['owner', 'manager']);

    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid items.', 'Item tidak sah.');
    }

    const db = getAdminClient();

    // the import must belong to this workspace and still be proposed
    const { data: imp } = await db
      .from('ratecard_imports')
      .select('id, status, workspace_id')
      .eq('id', importId)
      .maybeSingle();
    if (!imp || (imp as { workspace_id: string }).workspace_id !== workspaceId) {
      return errorResponse(404, 'NOT_FOUND', 'Import not found.', 'Import tidak dijumpai.');
    }
    if ((imp as { status: string }).status !== 'proposed') {
      return errorResponse(409, 'ALREADY_CONFIRMED', 'This import was already handled.', 'Import ini telah dikendalikan.');
    }

    // next version number (copy-on-write)
    const { data: current } = await db
      .from('rate_cards')
      .select('id, version, name, is_active')
      .eq('workspace_id', workspaceId)
      .order('version', { ascending: false })
      .limit(1);
    const cur = (current ?? [])[0] as { id: string; version: number; name: string } | undefined;
    const { data: live } = await db.from('rate_cards').select('id').eq('workspace_id', workspaceId).eq('is_active', true).maybeSingle();
    const liveId = (live as { id: string } | null)?.id ?? null;
    const nextVersion = (cur?.version ?? 0) + 1;

    // 1. new rate card (inactive until activate)
    const { data: card, error: cardErr } = await db
      .from('rate_cards')
      .insert({
        workspace_id: workspaceId,
        name: `${cur?.name?.split(' v')[0] ?? 'Rate card'} v${nextVersion}`,
        version: nextVersion,
        is_active: false,
      })
      .select('id, version')
      .single();
    if (cardErr || !card) throw new Error(`rate card insert failed: ${cardErr?.message}`);
    const cardRow = card as { id: string; version: number };

    // 2. copy current rules (copy-on-write); a first card starts with editable
    //    defaults: 50% deposit, SST off until the owner confirms registration
    let ruleRows: { kind: string; name: string; params: Record<string, unknown>; priority: number; active: boolean }[] = [];
    if (cur) {
      const { data: rules, error } = await db.from('rules').select('kind, name, params, priority, active').eq('rate_card_id', liveId ?? cur.id);
      if (error) throw new Error(`rules load failed: ${error.message}`);
      ruleRows = (rules ?? []) as typeof ruleRows;
    }
    if (ruleRows.length === 0) {
      ruleRows = [
        { kind: 'deposit', name: 'Deposit 50%', params: { rate_bps: 5000, basis: 'subtotal', round_to_sen: 100 }, priority: 100, active: true },
        {
          kind: 'tax',
          name: 'SST',
          params: { sst_registered: false, label: 'SST', rate_bps_by_category: { equipment: 600, crew: 800, transport: 800 }, default_rate_bps: 800, confirm_note: 'Turn SST on only if registered; confirm rates with your accountant.' },
          priority: 100,
          active: true,
        },
      ];
    }
    const rulesIns = await db.from('rules').insert(ruleRows.map((r) => ({ workspace_id: workspaceId, rate_card_id: cardRow.id, ...r })));
    if (rulesIns.error) throw new Error(`rules insert failed: ${rulesIns.error.message}`);

    // 3. insert items (+ tiers)
    const itemIds = new Map<string, string>();
    for (const item of parsed.data.items) {
      const { data: inserted, error: itemErr } = await db
        .from('rate_items')
        .insert({
          workspace_id: workspaceId,
          rate_card_id: cardRow.id,
          code: item.code,
          name: item.name,
          category: item.category,
          unit_type: item.unit_type,
          unit_label: item.unit_label,
          rate_sen: item.rate_sen,
          cost_sen: item.cost_sen,
          tier_basis: item.tiers.length > 0 ? (item.unit_type === 'per_pax' ? 'pax' : 'quantity') : null,
          aliases: item.aliases,
          is_package: false,
          sort_order: 100,
          active: true,
        })
        .select('id')
        .single();
      if (itemErr || !inserted) throw new Error(`rate item ${item.code} failed: ${itemErr?.message}`);
      const itemRow = inserted as { id: string };
      itemIds.set(item.code, itemRow.id);
      if (item.tiers.length > 0) {
        const tierIns = await db.from('rate_item_tiers').insert(
          item.tiers.map((t) => ({
            workspace_id: workspaceId,
            rate_item_id: itemRow.id,
            tier_label: t.label,
            min_value: t.min,
            max_value: t.max,
            rate_sen: t.rate_sen,
            cost_sen: null,
          })),
        );
        if (tierIns.error) throw new Error(`tiers for ${item.code} failed: ${tierIns.error.message}`);
      }
    }

    // 4. inventory rows; an item sharing a stock code consumes that stock 1:1
    for (const inv of parsed.data.inventory) {
      const { error } = await db.from('inventory_items').upsert(
        { workspace_id: workspaceId, code: inv.code, name: inv.name, quantity_owned: inv.quantity_owned },
        { onConflict: 'workspace_id,code' },
      );
      if (error) throw new Error(`inventory ${inv.code} failed: ${error.message}`);
    }
    const { data: stock, error: stockErr } = await db.from('inventory_items').select('id, code').eq('workspace_id', workspaceId);
    if (stockErr) throw new Error(`inventory load failed: ${stockErr.message}`);
    const links = ((stock ?? []) as { id: string; code: string }[]).flatMap((s) => {
      const itemId = itemIds.get(s.code);
      return itemId ? [{ workspace_id: workspaceId, rate_item_id: itemId, inventory_item_id: s.id, basis: 'quantity', qty_per: 1 }] : [];
    });
    // keep hand-made links from the previous card (matched by item code)
    if (liveId) {
      const { data: old, error } = await db.from('rate_item_inventory').select('inventory_item_id, basis, qty_per, rate_items!inner(code, rate_card_id)').eq('rate_items.rate_card_id', liveId);
      if (error) throw new Error(`links load failed: ${error.message}`);
      for (const l of (old ?? []) as unknown as { inventory_item_id: string; basis: string; qty_per: number; rate_items: { code: string } }[]) {
        const itemId = itemIds.get(l.rate_items.code);
        if (itemId && !links.some((x) => x.rate_item_id === itemId && x.inventory_item_id === l.inventory_item_id)) {
          links.push({ workspace_id: workspaceId, rate_item_id: itemId, inventory_item_id: l.inventory_item_id, basis: l.basis, qty_per: l.qty_per });
        }
      }
    }
    if (links.length > 0) {
      const { error } = await db.from('rate_item_inventory').insert(links);
      if (error) throw new Error(`inventory links failed: ${error.message}`);
    }

    // 5. activate when asked, or when the workspace has no live card yet
    if (parsed.data.activate || !liveId) {
      if (liveId) {
        const off = await db.from('rate_cards').update({ is_active: false }).eq('id', liveId);
        if (off.error) throw new Error(`deactivate failed: ${off.error.message}`);
      }
      const on = await db.from('rate_cards').update({ is_active: true }).eq('id', cardRow.id);
      if (on.error) {
        if (liveId) await db.from('rate_cards').update({ is_active: true }).eq('id', liveId);
        throw new Error(`activate failed: ${on.error.message}`);
      }
    }

    // 6. import status + event
    await db.from('ratecard_imports').update({ status: 'confirmed', confirmed_at: new Date().toISOString() }).eq('id', importId);
    await db.from('events').insert({
      workspace_id: workspaceId,
      type: 'ratecard.imported',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { import_id: importId, version: nextVersion, item_count: parsed.data.items.length },
    });

    return NextResponse.json(
      { rate_card_id: cardRow.id, version: cardRow.version, item_count: parsed.data.items.length },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/workspaces/:id/ratecard/import/:importId/confirm');
  }
}
