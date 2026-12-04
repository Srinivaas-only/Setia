import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { serverEnv } from '@/lib/env';

/**
 * Secret-key server client (TECH §3.2, §11.1).
 * SUPABASE_SECRET_KEY = sb_secret_… bypasses RLS — server only.
 * ESLint forbids importing this from components/** or any 'use client' file.
 */

let cached: SupabaseClient | null = null;

export function getAdminClient(): SupabaseClient {
  if (cached) return cached;
  const env = serverEnv();
  cached = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}

/** For tests: reset the singleton. */
export function resetAdminClient(): void {
  cached = null;
}
