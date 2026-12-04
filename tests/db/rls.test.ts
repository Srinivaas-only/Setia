/**
 * B11 — cross-tenant RLS isolation test (NFR-13, TECH §3.2).
 *
 * Runs ONLY when a real Supabase backend is available (`SUPABASE_URL` env,
 * with SUPABASE_ANON_KEY for the publishable client and TEST_SUPABASE_SECRET_KEY /
 * SUPABASE_SECRET_KEY for the admin bootstrap client). Otherwise the suite
 * skips with a reason — per the user's instruction: never fake a DB.
 *
 * Setup (when enabled): creates two users A and B, two workspaces, one
 * membership each (via the admin client), then verifies with the
 * publishable (RLS-bound) client that A sees zero rows of B in every §3.2
 * table, anon sees nothing, and A cannot insert into B's workspace.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  'sb_publishable_placeholder';
const ADMIN_URL = process.env.TEST_SUPABASE_URL ?? SUPABASE_URL;
const ADMIN_KEY = process.env.TEST_SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SECRET_KEY;

// A real backend is either a hosted project or a local `supabase start`
// (localhost:54321). Placeholder defaults are NOT a backend.
const hasRealBackend = Boolean(
  SUPABASE_URL &&
  ADMIN_KEY &&
  !String(ADMIN_KEY).startsWith('sb_secret_placeholder') &&
  !String(ADMIN_KEY).startsWith('sb_secret_ci_placeholder'),
);

// Every table in TECH §3.2 with a workspace_id column (0002_rls member-select loop).
const WS_TABLES = [
  'rate_cards', 'rate_items', 'rate_item_tiers', 'rules', 'inventory_items', 'rate_item_inventory',
  'clients', 'jobs', 'bookings', 'allocations', 'inbound_messages', 'pipeline_runs',
  'quote_versions', 'change_requests', 'questions', 'approvals', 'quote_acceptances',
  'payments', 'events', 'telegram_links', 'ratecard_imports',
] as const;

describe.skipIf(!hasRealBackend)('RLS cross-tenant isolation (B11)', () => {
  let admin: SupabaseClient;
  let userA: SupabaseClient;
  let userB: SupabaseClient;
  let anon: SupabaseClient;
  let wsA: string;
  let wsB: string;

  beforeAll(async () => {
    admin = createClient(String(ADMIN_URL), String(ADMIN_KEY), { auth: { persistSession: false } });

    const emailA = `setia-rls-a-${Date.now()}@example.test`;
    const emailB = `setia-rls-b-${Date.now()}@example.test`;
    const pw = 'Setia-Test-Passw0rd!';
    const uA = await admin.auth.admin.createUser({ email: emailA, password: pw, email_confirm: true });
    const uB = await admin.auth.admin.createUser({ email: emailB, password: pw, email_confirm: true });
    if (uA.error || uB.error) {
      throw new Error(`user creation failed: ${uA.error?.message ?? uB.error?.message}`);
    }

    const mk = async (slug: string): Promise<string> => {
      const { data, error } = await admin
        .from('workspaces')
        .insert({ slug, name: `RLS test ${slug}`, vertical: 'generic', is_demo: false })
        .select('id')
        .single();
      if (error) throw new Error(`workspace creation failed: ${error.message}`);
      return data.id as string;
    };
    wsA = await mk(`rls-a-${Date.now() % 100000}`);
    wsB = await mk(`rls-b-${Date.now() % 100000}`);
    const { error: mErr } = await admin.from('memberships').insert([
      { workspace_id: wsA, user_id: uA.data.user!.id, role: 'owner' },
      { workspace_id: wsB, user_id: uB.data.user!.id, role: 'owner' },
    ]);
    if (mErr) throw new Error(`membership creation failed: ${mErr.message}`);

    const signIn = async (email: string): Promise<SupabaseClient> => {
      const c = createClient(String(SUPABASE_URL), String(SUPABASE_ANON_KEY), {
        auth: { persistSession: false },
      });
      const { error } = await c.auth.signInWithPassword({ email, password: pw });
      if (error) throw new Error(`sign-in failed: ${error.message}`);
      return c;
    };
    userA = await signIn(emailA);
    userB = await signIn(emailB);
    anon = createClient(String(SUPABASE_URL), String(SUPABASE_ANON_KEY), { auth: { persistSession: false } });
  }, 120_000);

  it('A sees own workspace only, B likewise (workspaces table)', async () => {
    const { data: a } = await userA.from('workspaces').select('id');
    expect(a?.map((r: { id: string }) => r.id)).toEqual([wsA]);
    const { data: b } = await userB.from('workspaces').select('id');
    expect(b?.map((r: { id: string }) => r.id)).toEqual([wsB]);
  });

  for (const table of WS_TABLES) {
    it(`A reads 0 rows of B from ${table}`, async () => {
      const { data, error } = await userA.from(table).select('workspace_id').eq('workspace_id', wsB);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });
    it(`anon reads nothing from ${table}`, async () => {
      const { data, error } = await anon.from(table).select('workspace_id').limit(10);
      expect(error).toBeNull();
      expect(data ?? []).toEqual([]);
    });
  }

  it('A cannot insert into B workspace (jobs — no authenticated insert policy)', async () => {
    const { error } = await userA.from('jobs').insert({ workspace_id: wsB, client_label: 'Client A' });
    expect(error).not.toBeNull();
    const { count } = await admin
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', wsB);
    expect(count ?? 0).toBe(0);
  });

  it('A cannot insert into B workspace (rate_cards — editor policy scoped to own ws)', async () => {
    const { error } = await userA
      .from('rate_cards')
      .insert({ workspace_id: wsB, name: 'sneaky', version: 99, is_active: false });
    expect(error).not.toBeNull();
    const { count } = await admin
      .from('rate_cards')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', wsB);
    expect(count ?? 0).toBe(0);
  });
});

describe.skipIf(hasRealBackend)('RLS cross-tenant isolation (B11) — SKIPPED', () => {
  it('skips with reason when no real SUPABASE_URL is configured', () => {
    // Reason: no Supabase CLI / Docker / hosted project in this environment
    // (B01–B04 human provisioning tasks not done). The migrations are
    // byte-exact copies of TECH §3.1–3.4; this suite runs in CI once
    // `supabase start` is wired into the workflow (per the B11 plan).
    console.info('[rls.test] SUPABASE_URL not set to a real backend — skipping DB isolation tests (B11).');
    expect(true).toBe(true);
  });
});
