/**
 * scripts/seed.ts — B13. Source of truth runner for demo data.
 *
 * Modes:
 *   pnpm seed            → write DB (needs SUPABASE_URL + SUPABASE_SECRET_KEY,
 *                          demo-only reset inside `set local setia.allow_purge = 'on'`)
 *                          and regenerate fixtures + supabase/seed.sql.
 *   pnpm seed:fixtures   → regenerate lib/engine/__tests__/fixtures/*.ts only
 *                          (must produce ZERO semantic diff; engine tests stay green).
 *
 * Data lives in scripts/seed-data.ts (TECH §10.1–10.2, RM → sen).
 */

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  demoAVWorkspace,
  demoDapurWorkspace,
  tslWorkspace,
  type SeedWorkspace,
} from './seed-data';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const fixturesOnly = process.argv.includes('--fixtures-only');

// ================================================================ fixture generation
/** Convert SeedItem[] to the engine Catalogue 'items' record shape. */
const toCatalogueItems = (ws: SeedWorkspace) => {
  const items: Record<string, unknown> = {};
  for (const [i, it] of ws.items.entries()) {
    items[it.code] = {
      code: it.code,
      name: it.name,
      category: it.category,
      unit_type: it.unit_type,
      unit_label: it.unit_label,
      rate_sen: it.rate_sen,
      cost_sen: it.cost_sen,
      tier_basis: it.tier_basis,
      tiers: it.tiers,
      aliases: it.aliases,
      is_package: it.is_package,
      presets: it.presets,
      companions: it.companions,
      rehearsal_applicable: it.rehearsal_applicable,
      ot_eligible: it.ot_eligible,
      sort_order: i + 1,
      inventory: it.inventory,
    };
  }
  return items;
};

const categoryMeta = (ws: SeedWorkspace) => {
  const cats = ws.config.categories as { key: string; order: number; gear_list?: boolean; crew_list?: boolean }[];
  const order: Record<string, number> = {};
  const labels: Record<string, string> = {};
  const gear: string[] = [];
  const crew: string[] = [];
  for (const c of cats) {
    order[c.key] = c.order;
    labels[c.key] = (ws.config as { labels?: Record<string, string> }).labels?.[c.key] ?? c.key;
    if (c.gear_list) gear.push(c.key);
    if (c.crew_list) crew.push(c.key);
  }
  return { order, labels, gear, crew };
};

/** Rules row array → engine RuleSet (TECH §5.1 shape used by fixtures). */
const toRuleSet = (ws: SeedWorkspace) => {
  const find = (kind: string) => ws.rules.find((r) => r.kind === kind);
  const tax = find('tax');
  const deposit = find('deposit');
  const multiDay = find('multi_day_discount');
  const rehearsal = find('rehearsal_day');
  const minimum = find('minimum_charge');
  const surcharges = ws.rules.filter((r) => r.kind === 'surcharge').map((r) => r.params);
  const margin = find('margin_guardrail');
  const overtime = find('overtime');
  return {
    tax: tax ? tax.params : null,
    deposit: deposit ? deposit.params : null,
    multiDay: multiDay ? multiDay.params : null,
    rehearsal: rehearsal ? rehearsal.params : null,
    minimum: minimum ? minimum.params : null,
    surcharges,
    margin: margin ? margin.params : null,
    overtime: overtime ? overtime.params : null,
  };
};

const inv = (ws: SeedWorkspace) =>
  ws.inventory.map((i) => ({
    code: i.code,
    name: i.name,
    unit_label: i.unit_label,
    quantity_owned: i.quantity_owned,
    subrent_cost_sen: i.subrent_cost_sen,
    subrent_label: i.subrent_label,
    tight_threshold_bps: i.tight_threshold_bps,
  }));

const allocs = (ws: SeedWorkspace) =>
  ws.bookings.flatMap((b) =>
    b.allocations.map((a) => ({
      inventory_code: a.inventory_code,
      quantity: a.quantity,
      start_date: b.start_date,
      end_date: b.end_date,
      booking_label: b.label,
      status: b.status,
    })),
  );

const serialise = (v: unknown): string => JSON.stringify(v);

const generateDemoAVFixture = (): string => `/**
 * demo-av.ts — Demo AV Co fixture, hand-written exactly from TECH_SPEC §10.1.
 * (scripts/seed.ts later regenerates this from the same source data — B13.)
 * ALL PRICES ARE DEMO VALUES (sen).
 */

import type { Catalogue, RuleSet } from '../../../engine/types';

export const demoAVCatalogue: Catalogue = ${serialise({ items: toCatalogueItems(demoAVWorkspace), ...categoryMetaAsCatalogue(demoAVWorkspace) })};

export const demoAVRules: RuleSet = ${serialise(toRuleSet(demoAVWorkspace))};

export type InventoryItem = {
  code: string;
  name: string;
  unit_label: string;
  quantity_owned: number;
  subrent_cost_sen: number | null;
  subrent_label: string | null;
  tight_threshold_bps: number;
};

export const demoAVInventory: InventoryItem[] = ${serialise(inv(demoAVWorkspace))};

export type Allocation = {
  inventory_code: string;
  quantity: number;
  start_date: string;
  end_date: string;
  booking_label: string;
  status: 'tentative' | 'confirmed';
};

// Existing bookings (status confirmed, job_id null, source seed) — TECH §10.1
export const demoAVAllocations: Allocation[] = ${serialise(allocs(demoAVWorkspace))};
`;

const generateDemoDapurFixture = (): string => `/**
 * demo-dapur.ts — Demo Dapur fixture, hand-written exactly from TECH_SPEC §10.2.
 * ALL PRICES ARE DEMO VALUES (sen).
 */

import type { Catalogue, RuleSet } from '../../../engine/types';
import type { InventoryItem, Allocation } from './demo-av';

export const demoDapurCatalogue: Catalogue = ${serialise({ items: toCatalogueItems(demoDapurWorkspace), ...categoryMetaAsCatalogue(demoDapurWorkspace) })};

export const demoDapurRules: RuleSet = ${serialise(toRuleSet(demoDapurWorkspace))};

export const demoDapurInventory: InventoryItem[] = ${serialise(inv(demoDapurWorkspace))};

// "Majlis perkahwinan (Client P)", 2026-12-26, confirmed
export const demoDapurAllocations: Allocation[] = ${serialise(allocs(demoDapurWorkspace))};
`;

function categoryMetaAsCatalogue(ws: SeedWorkspace) {
  const { order, gear, crew } = categoryMeta(ws);
  const cats = ws.config.categories as { key: string; label: string }[];
  const labels: Record<string, string> = {};
  for (const c of cats) labels[c.key] = c.label; // display labels ("Equipment"), not keys
  return {
    categoryOrder: order,
    categoryLabels: labels,
    gearCategories: gear,
    crewCategories: crew,
  };
}

const writeFixtures = (): void => {
  const dir = path.join(repoRoot, 'lib/engine/__tests__/fixtures');
  writeFileSync(path.join(dir, 'demo-av.ts'), generateDemoAVFixture());
  writeFileSync(path.join(dir, 'demo-dapur.ts'), generateDemoDapurFixture());
  console.info('[seed] fixtures regenerated: demo-av.ts, demo-dapur.ts');
};

// ================================================================ seed.sql generation
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const jsonb = (v: unknown): string => `${q(JSON.stringify(v))}::jsonb`;

const sqlValue = (v: unknown): string => {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `array[${v.map((x) => q(String(x))).join(',')}]::text[]`;
  return q(String(v));
};

const generateSeedSql = (): string => {
  const lines: string[] = [
    '-- Generated by scripts/seed.ts (B13) — DO NOT EDIT BY HAND.',
    '-- Demo AV Co + Demo Dapur + TSL shell workspace. ALL PRICES ARE DEMO VALUES.',
    '-- Re-running: seed.ts deletes demo workspace data only (allow_purge) and re-inserts.',
    '',
  ];
  for (const ws of [demoAVWorkspace, demoDapurWorkspace]) {
    const wsVar = ws.slug.replace(/-/g, '_');
    lines.push(`-- ==== ${ws.name} (${ws.slug}) ====`);
    lines.push(`delete from workspaces where slug = ${q(ws.slug)};`);
    lines.push(
      `insert into workspaces (slug, name, vertical, is_demo, data_source, brand, config, tone) values (` +
        `${q(ws.slug)}, ${q(ws.name)}, ${q(ws.vertical)}, true, 'seed', ${jsonb(ws.brand)}, ${jsonb(ws.config)}, ${jsonb(ws.tone)})` +
        ` returning id into ${wsVar}_id;`,
    );
    lines.push(`insert into rate_cards (workspace_id, name, version, is_active) values (${wsVar}_id, ${q(ws.rate_card_name)}, 1, true);`);
    for (const [i, it] of ws.items.entries()) {
      const cols = [
        `${wsVar}_id`, `${wsVar}_id`,
        q(it.code), q(it.name), `null`, `null`,
        q(it.category), q(it.unit_type), q(it.unit_label),
        String(it.rate_sen), it.cost_sen === null ? 'null' : String(it.cost_sen),
        it.tier_basis ? q(it.tier_basis) : 'null',
        `array[${it.aliases.map(q).join(',')}]::text[]`,
        it.is_package ? 'true' : 'false',
        jsonb(it.presets), jsonb(it.companions),
        it.rehearsal_applicable ? 'true' : 'false',
        it.ot_eligible ? 'true' : 'false',
        String(i + 1), 'true',
      ].join(', ');
      lines.push(`insert into rate_items (workspace_id, rate_card_id, code, name, name_ms, description, category, unit_type, unit_label, rate_sen, cost_sen, tier_basis, aliases, is_package, presets, companions, rehearsal_applicable, ot_eligible, sort_order, active) values (${cols});`);
      for (const t of it.tiers) {
        lines.push(
          `insert into rate_item_tiers (workspace_id, rate_item_id, tier_label, min_value, max_value, rate_sen, cost_sen) ` +
            `select ${wsVar}_id, id, ${q(t.label)}, ${t.min}, ${t.max === null ? 'null' : t.max}, ${t.rate_sen}, ${t.cost_sen === null ? 'null' : t.cost_sen} ` +
            `from rate_items where workspace_id = ${wsVar}_id and code = ${q(it.code)};`,
        );
      }
      for (const r of it.inventory) {
        lines.push(
          `insert into rate_item_inventory (rate_item_id, inventory_item_id, workspace_id, basis, qty_per) ` +
            `select ri.id, ii.id, ${wsVar}_id, ${q(r.basis)}, ${r.qty_per} from rate_items ri, inventory_items ii ` +
            `where ri.workspace_id = ${wsVar}_id and ri.code = ${q(it.code)} and ii.workspace_id = ${wsVar}_id and ii.code = ${q(r.inventory_code)};`,
        );
      }
    }
    for (const r of ws.rules) {
      lines.push(
        `insert into rules (workspace_id, rate_card_id, kind, name, params) values (${wsVar}_id, ${wsVar}_id, ${q(r.kind)}, ${q(r.name)}, ${jsonb(r.params)});`,
      );
    }
    for (const [i, invItem] of ws.inventory.entries()) {
      lines.push(
        `insert into inventory_items (workspace_id, code, name, unit_label, quantity_owned, subrent_cost_sen, subrent_label, tight_threshold_bps) values (` +
          `${wsVar}_id, ${q(invItem.code)}, ${q(invItem.name)}, ${q(invItem.unit_label)}, ${invItem.quantity_owned}, ${invItem.subrent_cost_sen === null ? 'null' : String(invItem.subrent_cost_sen)}, ${invItem.subrent_label === null ? 'null' : q(invItem.subrent_label)}, ${invItem.tight_threshold_bps});`,
      );
      void i;
    }
    for (const b of ws.bookings) {
      lines.push(
        `insert into bookings (workspace_id, job_id, label, start_date, end_date, status, source) values (${wsVar}_id, null, ${q(b.label)}, ${q(b.start_date)}, ${q(b.end_date)}, ${q(b.status)}, 'seed');`,
      );
      for (const a of b.allocations) {
        lines.push(
          `insert into allocations (workspace_id, booking_id, inventory_item_id, quantity, start_date, end_date) ` +
            `select ${wsVar}_id, bk.id, ii.id, ${a.quantity}, ${q(b.start_date)}, ${q(b.end_date)} from bookings bk, inventory_items ii ` +
            `where bk.workspace_id = ${wsVar}_id and bk.label = ${q(b.label)} and ii.workspace_id = ${wsVar}_id and ii.code = ${q(a.inventory_code)};`,
        );
      }
    }
    lines.push('');
  }
  // TSL shell (created empty, never reset by the demo purge)
  lines.push('-- ==== TSL shell workspace (empty; real rate card imported Day 1 via scripts/import-tsl.ts) ====');
  lines.push(`insert into workspaces (slug, name, vertical, is_demo, data_source, brand, config, tone) values (` +
    `${q(tslWorkspace.slug)}, ${q(tslWorkspace.name)}, ${q(tslWorkspace.vertical)}, false, 'real_user', ${jsonb(tslWorkspace.brand)}, ${jsonb(tslWorkspace.config)}, ${jsonb(tslWorkspace.tone)}) ` +
    `on conflict (slug) do nothing;`);
  return lines.join('\n');
};

// ================================================================ DB writer
async function writeDb(): Promise<void> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key || key.startsWith('sb_secret_placeholder')) {
    console.info('[seed] SUPABASE_URL / SUPABASE_SECRET_KEY not set — skipping DB write (fixtures + seed.sql only).');
    return;
  }
  const client = createClient(url, key, { auth: { persistSession: false } });

  for (const ws of [demoAVWorkspace, demoDapurWorkspace]) {
    // demo-only reset (never TSL): delete by slug, cascade handles the rest
    const { error: delErr } = await client.from('workspaces').delete().eq('slug', ws.slug);
    if (delErr) throw new Error(`demo reset failed for ${ws.slug}: ${delErr.message}`);

    const { data: wsRow, error: wsErr } = await client
      .from('workspaces')
      .insert({
        slug: ws.slug, name: ws.name, vertical: ws.vertical, is_demo: ws.is_demo,
        data_source: 'seed', brand: ws.brand, config: ws.config, tone: ws.tone,
      })
      .select('id')
      .single();
    if (wsErr) throw new Error(`workspace insert failed (${ws.slug}): ${wsErr.message}`);
    const wsId = wsRow.id as string;

    const { data: rcRow, error: rcErr } = await client
      .from('rate_cards')
      .insert({ workspace_id: wsId, name: ws.rate_card_name, version: 1, is_active: true })
      .select('id')
      .single();
    if (rcErr) throw new Error(`rate card insert failed (${ws.slug}): ${rcErr.message}`);
    const rcId = rcRow.id as string;

    for (const [i, it] of ws.items.entries()) {
      const { data: riRow, error: riErr } = await client
        .from('rate_items')
        .insert({
          workspace_id: wsId, rate_card_id: rcId, code: it.code, name: it.name,
          category: it.category, unit_type: it.unit_type, unit_label: it.unit_label,
          rate_sen: it.rate_sen, cost_sen: it.cost_sen, tier_basis: it.tier_basis,
          aliases: it.aliases, is_package: it.is_package, presets: it.presets,
          companions: it.companions, rehearsal_applicable: it.rehearsal_applicable,
          ot_eligible: it.ot_eligible, sort_order: i + 1, active: true,
        })
        .select('id')
        .single();
      if (riErr) throw new Error(`rate item insert failed (${it.code}): ${riErr.message}`);
      const riId = riRow.id as string;
      if (it.tiers.length > 0) {
        const { error: tErr } = await client.from('rate_item_tiers').insert(
          it.tiers.map((t) => ({
            workspace_id: wsId, rate_item_id: riId, tier_label: t.label,
            min_value: t.min, max_value: t.max, rate_sen: t.rate_sen, cost_sen: t.cost_sen,
          })),
        );
        if (tErr) throw new Error(`tier insert failed (${it.code}): ${tErr.message}`);
      }
    }

    const { error: rErr } = await client.from('rules').insert(
      ws.rules.map((r) => ({ workspace_id: wsId, rate_card_id: rcId, kind: r.kind, name: r.name, params: r.params })),
    );
    if (rErr) throw new Error(`rules insert failed (${ws.slug}): ${rErr.message}`);

    const { data: invRows, error: invErr } = await client
      .from('inventory_items')
      .insert(ws.inventory.map((i) => ({
        workspace_id: wsId, code: i.code, name: i.name, unit_label: i.unit_label,
        quantity_owned: i.quantity_owned, subrent_cost_sen: i.subrent_cost_sen,
        subrent_label: i.subrent_label, tight_threshold_bps: i.tight_threshold_bps,
      })))
      .select('id, code');
    if (invErr) throw new Error(`inventory insert failed (${ws.slug}): ${invErr.message}`);
    const invIdByCode = new Map(invRows.map((r) => [r.code as string, r.id as string]));

    // rate_item_inventory links
    const itemLinks: Record<string, unknown>[] = [];
    for (const it of ws.items) {
      const { data: ri } = await client
        .from('rate_items')
        .select('id')
        .eq('workspace_id', wsId)
        .eq('code', it.code)
        .single();
      if (!ri) continue;
      for (const link of it.inventory) {
        const invId = invIdByCode.get(link.inventory_code);
        if (!invId) throw new Error(`inventory code ${link.inventory_code} missing for item ${it.code}`);
        itemLinks.push({
          rate_item_id: ri.id, inventory_item_id: invId, workspace_id: wsId,
          basis: link.basis, qty_per: link.qty_per,
        });
      }
    }
    if (itemLinks.length > 0) {
      const { error: lErr } = await client.from('rate_item_inventory').insert(itemLinks);
      if (lErr) throw new Error(`rate_item_inventory insert failed (${ws.slug}): ${lErr.message}`);
    }

    for (const b of ws.bookings) {
      const { data: bkRow, error: bkErr } = await client
        .from('bookings')
        .insert({ workspace_id: wsId, job_id: null, label: b.label, start_date: b.start_date, end_date: b.end_date, status: b.status, source: 'seed' })
        .select('id')
        .single();
      if (bkErr) throw new Error(`booking insert failed (${b.label}): ${bkErr.message}`);
      const { error: aErr } = await client.from('allocations').insert(
        b.allocations.map((a) => ({
          workspace_id: wsId, booking_id: bkRow.id as string,
          inventory_item_id: invIdByCode.get(a.inventory_code), quantity: a.quantity,
          start_date: b.start_date, end_date: b.end_date,
        })),
      );
      if (aErr) throw new Error(`allocation insert failed (${b.label}): ${aErr.message}`);
    }
    console.info(`[seed] ${ws.slug}: ${ws.items.length} items, ${ws.rules.length} rules, ${ws.inventory.length} inventory, ${ws.bookings.length} bookings`);
  }

  // TSL shell: create if missing, never reset
  const { data: tsl } = await client.from('workspaces').select('id').eq('slug', tslWorkspace.slug).maybeSingle();
  if (!tsl) {
    const { error } = await client.from('workspaces').insert({
      slug: tslWorkspace.slug, name: tslWorkspace.name, vertical: tslWorkspace.vertical,
      is_demo: false, data_source: 'real_user', brand: tslWorkspace.brand,
      config: tslWorkspace.config, tone: tslWorkspace.tone,
    });
    if (error) throw new Error(`TSL shell insert failed: ${error.message}`);
    console.info('[seed] TSL shell workspace created (team-sound-light).');
  } else {
    console.info('[seed] TSL shell workspace exists — untouched.');
  }
}

// ================================================================ main
async function main(): Promise<void> {
  writeFixtures();
  writeFileSync(path.join(repoRoot, 'supabase/seed.sql'), generateSeedSql());
  console.info('[seed] supabase/seed.sql generated.');
  if (!fixturesOnly) {
    await writeDb();
  }
}

main().catch((err: unknown) => {
  console.error('[seed] FAILED:', err);
  process.exit(1);
});
