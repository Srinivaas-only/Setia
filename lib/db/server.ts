/**
 * lib/db/server.ts — browser-facing server client (cookies, publishable
 * key, RLS-bound) per TECH §2 lib/db, §11.1.
 * Uses @supabase/ssr createServerClient for Next.js App Router cookie
 * handling. RLS enforces member-only access server-side.
 *
 * Money rule reminder: no money handled here.
 */

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { publicEnv } from '@/lib/env';

export async function createClientWithCookies(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component — middleware refreshes sessions.
        }
      },
    },
  });
}
