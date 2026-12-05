/**
 * app/login/page.tsx — magic-link sign-in (TECH §8.3, B45).
 * Client component: asks for the email, calls supabase.auth.signInWithOtp
 * (magic link), shows the "check your email" state.
 */

'use client';

import { useEffect, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '@/lib/env';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('error') === 'link') {
      setError('Pautan tidak sah atau dibuka di pelayar lain — minta pautan baru. / That link failed (expired, or opened in a different browser). Request a new one.');
    }
  }, []);

  async function sendLink(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const supabase = createBrowserClient(
        publicEnv().NEXT_PUBLIC_SUPABASE_URL,
        publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      );
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error: err } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: redirectTo },
      });
      if (err) throw err;
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-sm rounded-2xl border bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Sign in to Setia</h1>
        <p className="mt-2 text-sm text-slate-600">
          Kami akan hantar pautan ajaib ke emel anda. / We will send a magic link to your email.
        </p>
        {sent ? (
          <p className="mt-6 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
            Semak emel anda untuk pautan itu. / Check your email for the link.
          </p>
        ) : (
          <form onSubmit={sendLink} className="mt-6 space-y-4">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="anda@bisnes.com"
              className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-900 focus:border-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-slate-900 px-4 py-3 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? 'Memuat…' : 'Hantar pautan / Send link'}
            </button>
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
          </form>
        )}
      </div>
    </main>
  );
}
