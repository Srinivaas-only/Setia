/**
 * scripts/tsl-demo/seed.ts — write the synthetic dataset to CSV and (with
 * --db) load it into its own demo workspace `tsl-demo`.
 *
 *   npx tsx scripts/tsl-demo/seed.ts                      # CSV files only
 *   npx tsx --env-file=.env.local scripts/tsl-demo/seed.ts --db --owner you@example.com
 *
 * The workspace is flagged is_demo / data_source=seed, so nothing in it can
 * ever count as real usage. Re-running rebuilds that workspace only.
 * --owner makes it that person's first company (console and Telegram).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ENGINE_VERSION } from '../../lib/engine/version';
import { CONFIG, INVENTORY, ITEMS, RULES, STAFF, SUPPLIERS, TONE, VENUES } from './data';
import { addDays, generateEvents, type SyntheticEvent } from './generate';

const SLUG = 'tsl-demo';
const OUT = 'data/tsl-synthetic';

const money = (sen: number): string => (sen / 100).toFixed(2);
const csv = (name: string, header: string[], rows: (string | number)[][]): void => {
  const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  writeFileSync(`${OUT}/${name}.csv`, `${[header, ...rows].map((r) => r.map(cell).join(',')).join('\n')}\n`);
};

let s = 7;
const rand = (): number => (s = (s * 48271) % 2147483647) / 2147483647;
const pickFrom = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;

function writeCsvs(events: SyntheticEvent[]): void {
  mkdirSync(OUT, { recursive: true });
  csv('rate_card', ['code', 'name', 'category', 'unit', 'unit_label', 'rate_rm', 'cost_rm', 'aliases'],
    ITEMS.map((i) => [i.code, i.name, i.category, i.unit_type, i.unit_label, money(i.rate_sen), money(i.cost_sen ?? 0), i.aliases.join('|')]));
  csv('package_tiers', ['code', 'tier', 'min_pax', 'max_pax', 'rate_rm'],
    ITEMS.flatMap((i) => i.tiers.map((t) => [i.code, t.label, t.min, t.max ?? '', money(t.rate_sen)])));
  csv('equipment', ['code', 'name', 'unit', 'owned', 'subrent_rm_per_day', 'first_call'],
    INVENTORY.map((i) => [i.code, i.name, i.unit_label, i.quantity_owned, money(i.subrent_cost_sen ?? 0), i.subrent_label ?? '']));
  csv('suppliers', ['supplier', 'category'], SUPPLIERS.map(([n, c]) => [n, c]));
  csv('staff', ['name', 'specialty', 'seniority'], STAFF.map((r) => [...r]));
  csv('venues', ['venue', 'city', 'outstation'], VENUES.map((v) => [v.label, v.city, v.outstation ? 'yes' : 'no']));
  csv('events', ['ref', 'client', 'title', 'type', 'venue', 'pax', 'setup_dates', 'show_dates', 'status', 'subtotal_rm', 'sst_rm', 'total_rm', 'paid_rm', 'outstanding_rm'],
    events.map((e) => {
      const paid = e.paid.reduce((a, p) => a + p.amount_sen, 0);
      const t = e.result.totals;
      return [e.ref, e.client, e.spec.title, e.kind, e.spec.venue?.label ?? '', e.spec.pax ?? '', e.spec.rehearsal_dates.join(' '), e.spec.show_dates.join(' '), e.status,
        money(t.subtotal_sen), money(t.tax_sen), money(t.total_sen), money(paid), money(e.status === 'cancelled' ? 0 : t.total_sen - paid)];
    }));
  csv('costing_lines', ['event_ref', 'item', 'category', 'quantity', 'days', 'amount_rm', 'cost_rm'],
    events.flatMap((e) => e.result.lines.map((l) => [e.ref, l.name, l.category, l.quantity, l.days ?? '', money(l.amount_sen), l.cost_sen === null ? '' : money(l.cost_sen)])));
  csv('equipment_bookings', ['event_ref', 'equipment', 'quantity', 'out_date', 'due_back'],
    events.filter((e) => e.status === 'confirmed' || e.status === 'completed' || e.status === 'quoted').flatMap((e) => e.demand.map((d) => [e.ref, d.inventory_code, d.quantity, e.out_date, e.back_date])));
  csv('sub_rentals', ['event_ref', 'equipment', 'quantity', 'supplier'],
    events.filter((e) => e.status !== 'cancelled').flatMap((e) => e.subrented.map((r) => [e.ref, r.inventory_code, r.quantity, r.supplier])));
  csv('payments', ['event_ref', 'received_on', 'stage', 'amount_rm'],
    events.flatMap((e) => e.paid.map((p) => [e.ref, p.on, p.kind === 'deposit' ? 'deposit 50%' : p.kind === 'other' ? 'second 30%' : 'final 20%', money(p.amount_sen)])));
  const active = events.filter((e) => e.status === 'completed' || e.status === 'confirmed');
  csv('crew_assignments', ['event_ref', 'staff', 'role_area', 'seniority'],
    active.flatMap((e) => {
      const areas = new Set<string>(['stage']);
      for (const l of e.result.lines) if (l.category === 'audio' || l.category === 'lighting' || l.category === 'video') areas.add(l.category);
      if (e.result.totals.total_sen > 2_500_000) areas.add('operations');
      return [...areas].map((area) => {
        const pool = STAFF.filter((p) => p[1] === area);
        const senior = pool.filter((p) => p[2] === 'senior' || p[2] === 'manager');
        const who = e.result.totals.total_sen > 2_000_000 && senior.length ? pickFrom(senior) : pickFrom(pool.length ? pool : STAFF);
        return [e.ref, who[0], who[1], who[2]];
      });
    }));
  csv('expenses', ['event_ref', 'date', 'type', 'amount_rm'],
    active.filter((e) => e.out_date <= '2026-12-05').flatMap((e) => {
      const days = [...e.spec.rehearsal_dates, ...e.spec.show_dates];
      const crew = 4 + Math.floor(rand() * 7);
      return days.flatMap((d) => [
        [e.ref, d, 'crew meals', (crew * (45 + Math.floor(rand() * 6))).toFixed(2)],
        [e.ref, d, 'per diem', (crew * 20).toFixed(2)],
        [e.ref, d, 'petrol and toll', (90 + rand() * (e.spec.flags.outstation ? 600 : 180)).toFixed(2)],
      ]);
    }));
  csv('damage_repairs', ['date', 'equipment', 'what_happened', 'fault', 'handled_by', 'charged_to', 'cost_rm'], [
    ['2026-10-09', 'ULXD-HH', 'Dropped handheld, bent grille', 'negligence', 'in-house technician', 'client', '85.00'],
    ['2026-10-21', 'MH-SPOT', 'Pan motor failure', 'unavoidable', 'manufacturer', 'nobody', '640.00'],
    ['2026-11-04', 'LED-P39', 'Two dead modules after transit', 'unavoidable', 'in-house technician', 'nobody', '310.00'],
    ['2026-11-17', 'X15', 'Drink spilled into monitor', 'negligence', 'third-party repairer', 'client', '420.00'],
    ['2026-11-29', 'TRUSS', 'Scratched section during dismantle', 'negligence', 'in-house technician', 'crew vendor', '90.00'],
    ['2026-12-02', 'SPARK', 'Heater fault', 'unavoidable', 'in-house technician', 'nobody', '120.00'],
  ]);
}

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

async function findUser(db: SupabaseClient, email: string): Promise<string> {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit.id;
    if (data.users.length < 200) break;
  }
  const made = await db.auth.admin.createUser({ email, email_confirm: true });
  if (made.error) throw new Error(`create user: ${made.error.message}`);
  return made.data.user.id;
}

async function load(events: SyntheticEvent[], ownerEmail: string): Promise<void> {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });
  const owner = await findUser(db, ownerEmail);

  const old = must(await db.from('workspaces').select('id, is_demo').eq('slug', SLUG).maybeSingle(), 'lookup') as { id: string; is_demo: boolean } | null;
  let keepLinks: Record<string, unknown>[] = [];
  if (old) {
    if (!old.is_demo) throw new Error(`${SLUG} is not a demo workspace — refusing to rebuild it`);
    keepLinks = must(await db.from('telegram_links').select('user_id, telegram_user_id, chat_id, active').eq('workspace_id', old.id), 'links') ?? [];
    must(await db.rpc('delete_workspace', { p_ws: old.id }), 'reset');
  }

  const ws = (must(await db.from('workspaces').insert({
    slug: SLUG, name: 'Team Sound & Light (Demo data)', vertical: 'av', is_demo: true, data_source: 'seed',
    brand: { address_line: 'Demo quotation — Klang Valley, Malaysia' }, config: CONFIG, tone: TONE,
  }).select('id').single(), 'workspace') as { id: string }).id;
  must(await db.from('memberships').insert({ workspace_id: ws, user_id: owner, role: 'owner', is_team: true, created_at: '2020-01-01T00:00:00Z' }), 'membership');

  // keep (or move) the owner's phone linked to this company
  const mine = must(await db.from('telegram_links').select('user_id, telegram_user_id, chat_id, active').eq('user_id', owner), 'own links') ?? [];
  if (mine.length) must(await db.from('telegram_links').update({ workspace_id: ws }).eq('user_id', owner), 'move link');
  // deleting the old workspace removed its links (the owner's included): put every phone back
  if (keepLinks.length) {
    must(await db.from('telegram_links').insert(keepLinks.map((l) => ({ ...l, workspace_id: ws }))), 'restore links');
    // everyone else who had joined the demo keeps access too
    const others = [...new Set(keepLinks.map((l) => l.user_id as string))].filter((id) => id !== owner);
    if (others.length) must(await db.from('memberships').upsert(others.map((id) => ({ workspace_id: ws, user_id: id, role: 'owner', is_team: false })), { onConflict: 'workspace_id,user_id' }), 'restore members');
  }

  const card = (must(await db.from('rate_cards').insert({ workspace_id: ws, name: 'Synthetic rate card 2026', version: 1, is_active: true }).select('id').single(), 'card') as { id: string }).id;

  const items = must(await db.from('rate_items').insert(ITEMS.map((i, n) => ({
    workspace_id: ws, rate_card_id: card, code: i.code, name: i.name, category: i.category, unit_type: i.unit_type, unit_label: i.unit_label,
    rate_sen: i.rate_sen, cost_sen: i.cost_sen, tier_basis: i.tier_basis, aliases: i.aliases, is_package: i.is_package, presets: i.presets,
    companions: i.companions, rehearsal_applicable: i.rehearsal_applicable, ot_eligible: i.ot_eligible, sort_order: n + 1, active: true,
  }))).select('id, code'), 'items') as { id: string; code: string }[];
  const itemId = new Map(items.map((i) => [i.code, i.id]));
  const tierRows = ITEMS.flatMap((i) => i.tiers.map((t) => ({ workspace_id: ws, rate_item_id: itemId.get(i.code)!, tier_label: t.label, min_value: t.min, max_value: t.max, rate_sen: t.rate_sen, cost_sen: t.cost_sen })));
  must(await db.from('rate_item_tiers').insert(tierRows), 'tiers');
  must(await db.from('rules').insert(RULES.map((r) => ({ workspace_id: ws, rate_card_id: card, ...r }))), 'rules');
  const stock = must(await db.from('inventory_items').insert(INVENTORY.map((i) => ({ workspace_id: ws, ...i }))).select('id, code'), 'inventory') as { id: string; code: string }[];
  const stockId = new Map(stock.map((i) => [i.code, i.id]));
  must(await db.from('rate_item_inventory').insert(ITEMS.flatMap((i) => i.inventory.map((l) => ({ workspace_id: ws, rate_item_id: itemId.get(i.code)!, inventory_item_id: stockId.get(l.inventory_code)!, basis: l.basis, qty_per: l.qty_per })))), 'links');

  let done = 0;
  for (const e of events) {
    const client = (must(await db.from('clients').insert({ workspace_id: ws, label: e.client }).select('id').single(), 'client') as { id: string }).id;
    const job = (must(await db.from('jobs').insert({
      workspace_id: ws, client_id: client, title: e.spec.title, status: 'new', spec: e.spec, source: 'seed', created_by: owner,
      event_start: e.spec.show_dates[0], event_end: e.spec.show_dates.at(-1), venue_label: e.spec.venue?.label ?? null,
    }).select('id').single(), 'job') as { id: string }).id;
    const raw = must(await db.rpc('create_quote_version', {
      p_job: job, p_parent: null, p_spec: e.spec, p_snapshot: e.result, p_rate_card: card, p_engine: ENGINE_VERSION,
      p_inbound: null, p_change: null, p_source: 'seed', p_user: owner,
    }), 'version') as unknown;
    const version = (Array.isArray(raw) ? raw[0] : raw) as { id: string };

    const agreed = e.status === 'completed' || e.status === 'confirmed' || e.status === 'postponed';
    if (agreed) must(await db.from('approvals').insert({ workspace_id: ws, job_id: job, quote_version_id: version.id, approved_by: owner, channel: 'seed', approved_at: `${e.paid[0]?.on ?? addDays(e.out_date, -14)}T04:00:00Z` }), 'approval');
    const status = e.status === 'completed' ? 'completed' : e.status === 'confirmed' ? 'accepted' : e.status === 'cancelled' ? 'cancelled' : e.status === 'postponed' ? 'sent' : 'draft_ready';
    must(await db.from('jobs').update({ status, approved_version_id: agreed ? version.id : null }).eq('id', job), 'status');

    const released = e.status === 'cancelled' || e.status === 'postponed';
    const booking = (must(await db.from('bookings').insert({
      workspace_id: ws, job_id: job, label: `${e.spec.title} (${e.client})`, start_date: e.out_date, end_date: e.spec.show_dates.at(-1),
      status: released ? 'released' : e.status === 'quoted' ? 'tentative' : 'confirmed', source: 'seed',
    }).select('id').single(), 'booking') as { id: string }).id;
    if (e.demand.length) must(await db.from('allocations').insert(e.demand.map((d) => ({ workspace_id: ws, booking_id: booking, inventory_item_id: stockId.get(d.inventory_code)!, quantity: d.quantity, start_date: e.out_date, end_date: e.spec.show_dates.at(-1) }))), 'allocations');
    if (e.paid.length) must(await db.from('payments').insert(e.paid.map((p) => ({ workspace_id: ws, job_id: job, amount_sen: p.amount_sen, kind: p.kind, received_on: p.on, recorded_by: owner }))), 'payments');
    if (++done % 10 === 0) console.info(`  ${done}/${events.length} events`);
  }
  console.info(`Loaded ${SLUG}: ${ITEMS.length} rate items, ${INVENTORY.length} equipment, ${events.length} events. Owner: ${ownerEmail}`);
}

async function main(): Promise<void> {
  const events = generateEvents();
  writeCsvs(events);
  const by = events.reduce<Record<string, number>>((m, e) => ((m[e.status] = (m[e.status] ?? 0) + 1), m), {});
  console.info(`CSV written to ${OUT}: ${events.length} events ${JSON.stringify(by)}`);
  if (!process.argv.includes('--db')) return;
  const i = process.argv.indexOf('--owner');
  if (i === -1) throw new Error('--db needs --owner <email>');
  await load(events, process.argv[i + 1]!);
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
