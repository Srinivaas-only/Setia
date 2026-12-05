/**
 * app/auth/callback/route.ts — Supabase auth code exchange (TECH §8.3, B45).
 * Exchanges the magic-link code for a session (cookies via @supabase/ssr),
 * then redirects to /console.
 */

import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { publicEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const requested = url.searchParams.get('next') ?? '/console';
  const next = requested.startsWith('/') && !requested.startsWith('//') && !requested.includes('\\') ? requested : '/console';

  if (code) {
    const cookieStore = await cookies();
    const supabase = createServerClient(
      publicEnv().NEXT_PUBLIC_SUPABASE_URL,
      publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll(list) {
            for (const { name, value, options } of list) {
              try {
                cookieStore.set(name, value, options);
              } catch {
                // read-only context — middleware refreshes
              }
            }
          },
        },
      },
    );
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL(next, request.url));
    }
  }

  // missing/invalid code → back to login
  return NextResponse.redirect(new URL('/login?error=link', request.url));
}
