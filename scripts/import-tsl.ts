/**
 * scripts/import-tsl.ts — B32. Loads a private rate-card CSV folder into the
 * TSL workspace (slug `team-sound-light`) as rate card v1.
 *
 * Usage (human runs with real key + private data):
 *   SUPABASE_URL=… SUPABASE_SECRET_KEY=… npx tsx scripts/import-tsl.ts --dir <private path>
 *
 * The folder must contain: items.csv, tiers.csv, companions.csv,
 * inventory.csv, inventory-links.csv, rules.csv (headers per
 * templates/ratecard/*.csv, alias-tolerant per TECH §6.8).
 * Data files stay OUTSIDE the repo.
 *
 * Money rule: RM → integer sen once, in lib/ai/ratecard-import.ts.
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { parseCsv, buildCatalogueFromCsvs, catalogueToCsvs, type ImportCsvs } from '../lib/ai/ratecard-import';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--dir');
const dir = dirIdx !== -1 ? args[dirIdx + 1] : null;
const checkOnly = args.includes('--check'); // round-trip check, no DB

const REQUIRED = ['items.csv', 'tiers.csv', 'companions.csv', 'inventory.csv', 'rules.csv'];

function loadCsvs(dir: string): ImportCsvs {
  const files: Record<string, ImportedRowSafe> = {};
  for (const name of [...REQUIRED, 'inventory-links.csv']) {
    const p = path.join(dir, name);
    if (!existsSync(p)) {
      if (REQUIRED.includes(name)) throw new Error(`missing required file: ${p}`);
      continue;
    }
    files[name.replace('.csv', '')] = parseCsv(readFileSync(p, 'utf8')) as ImportedRowSafe;
  }
  return {
    items: files['items'] ?? [],
    tiers: files['tiers'] ?? [],
    companions: files['companions'] ?? [],
    inventory: files['inventory'] ?? [],
    inventoryLinks: files['inventory-links'] ?? [],
    rules: files['rules'] ?? [],
  };
}
type ImportedRowSafe = Record<string, string>[];

async function main(): Promise<void> {
  if (checkOnly) {
    // Round-trip check with the Demo AV data exported from the fixtures.
    // (The full T1 acceptance lives in
    // lib/ai/__tests__/ratecard-import.test.ts, which can import vitest
    // fixtures; this script only verifies export → parse → build runs clean
    // and the catalogue survives structurally.)
    const { demoAVCatalogue, demoAVRules, demoAVInventory } = await import('../lib/engine/__tests__/fixtures/demo-av');
    const csvsText = catalogueToCsvs(demoAVCatalogue, demoAVRules, demoAVInventory);
    const csvs = {
      items: parseCsv(csvsText.items),
      tiers: parseCsv(csvsText.tiers),
      companions: parseCsv(csvsText.companions),
      inventory: parseCsv(csvsText.inventory),
      inventoryLinks: parseCsv(csvsText['inventory-links']),
      rules: parseCsv(csvsText.rules),
    };
    const { catalogue, rules } = buildCatalogueFromCsvs(csvs);
    const imported = Object.keys(catalogue.items).length;
    if (imported !== Object.keys(demoAVCatalogue.items).length) {
      throw new Error(`round-trip check FAILED: ${imported} items imported, expected ${Object.keys(demoAVCatalogue.items).length}`);
    }
    if (rules.tax?.rate_bps_by_category === undefined) {
      throw new Error('round-trip check FAILED: tax rule lost');
    }
    console.info(`[import-tsl] round-trip check OK: ${imported} items, tax rule intact. (T1 totals verified in ratecard-import.test.ts)`);
    return;
  }

  if (!dir) {
    console.error('usage: npx tsx scripts/import-tsl.ts --dir <private csv path> [--check]');
    process.exit(1);
  }
  const csvs = loadCsvs(path.resolve(dir));
  const { catalogue, rules, inventory } = buildCatalogueFromCsvs(csvs);
  console.info(`[import-tsl] parsed ${Object.keys(catalogue.items).length} items, ${inventory.length} inventory rows, ${csvs.rules.length} rules`);

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key || key.startsWith('sb_secret_placeholder')) {
    console.info('[import-tsl] SUPABASE_URL/SUPABASE_SECRET_KEY not set — parsed only, no DB write (use --check for the round-trip test).');
    return;
  }
  const client = createClient(url, key, { auth: { persistSession: false } });

  // TSL workspace (create if missing — data_source real_user, B13 shell)
  const { data: ws } = await client.from('workspaces').select('id').eq('slug', 'team-sound-light').maybeSingle();
  let wsId = ws?.id as string | undefined;
  if (!wsId) {
    const { data, error } = await client
      .from('workspaces')
      .insert({ slug: 'team-sound-light', name: 'Team Sound & Light', vertical: 'av', is_demo: false, data_source: 'real_user' })
      .select('id')
      .single();
    if (error) throw new Error(`workspace create failed: ${error.message}`);
    wsId = data!.id as string;
  }

  // New rate card vN+1 (copy-on-write; activate)
  const { count } = await client.from('rate_cards').select('id', { count: 'exact', head: true }).eq('workspace_id', wsId);
  const nextVersion = (count ?? 0) + 1;
  const { data: rc, error: rcErr } = await client
    .from('rate_cards')
    .insert({ workspace_id: wsId, name: `TSL rate card v${nextVersion}`, version: nextVersion, is_active: true })
    .select('id')
    .single();
  if (rcErr) throw new Error(`rate card insert failed: ${rcErr.message}`);
  const rcId = rc!.id as string;

  // Deactivate older cards
  await client.from('rate_cards').update({ is_active: false }).eq('workspace_id', wsId).neq('id', rcId);

  for (const [i, item] of Object.values(catalogue.items).sort((a, b) => a.sort_order - b.sort_order).entries()) {
    const { data: ri, error } = await client
      .from('rate_items')
      .insert({
        workspace_id: wsId, rate_card_id: rcId, code: item.code, name: item.name,
        category: item.category, unit_type: item.unit_type, unit_label: item.unit_label,
        rate_sen: item.rate_sen, cost_sen: item.cost_sen, tier_basis: item.tier_basis,
        aliases: item.aliases, is_package: item.is_package, presets: item.presets,
        companions: item.companions, rehearsal_applicable: item.rehearsal_applicable,
        ot_eligible: item.ot_eligible, sort_order: i + 1, active: true,
      })
      .select('id')
      .single();
    if (error) throw new Error(`rate item ${item.code} failed: ${error.message}`);
    if (item.tiers.length > 0) {
      await client.from('rate_item_tiers').insert(item.tiers.map((t) => ({
        workspace_id: wsId, rate_item_id: ri!.id, tier_label: t.label, min_value: t.min,
        max_value: t.max, rate_sen: t.rate_sen, cost_sen: t.cost_sen,
      })));
    }
  }
  for (const r of csvs.rules) {
    const params = (() => { try { return JSON.parse(r.params_json ?? '{}') as Record<string, unknown>; } catch { return {}; } })();
    await client.from('rules').insert({ workspace_id: wsId, rate_card_id: rcId, kind: r.kind!.trim(), name: r.name?.trim() ?? r.kind!.trim(), params });
  }
  for (const invRow of inventory) {
    await client.from('inventory_items').insert({
      workspace_id: wsId, code: invRow.code, name: invRow.name, unit_label: invRow.unit_label,
      quantity_owned: invRow.quantity_owned, subrent_cost_sen: invRow.subrent_cost_sen,
      subrent_label: invRow.subrent_label, tight_threshold_bps: invRow.tight_threshold_bps,
    });
  }
  console.info(`[import-tsl] TSL rate card v${nextVersion} loaded (${Object.keys(catalogue.items).length} items).`);
}

main().catch((err: unknown) => {
  console.error('[import-tsl] FAILED:', err);
  process.exit(1);
});
