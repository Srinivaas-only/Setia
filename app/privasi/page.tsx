/**
 * app/privasi/page.tsx — privacy note (TECH §11.2, B73). Static page:
 * what Setia stores, for how long, and how to delete everything.
 * Linked from the landing page's Privacy section.
 */

import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';

export const dynamic = 'force-static';

export const metadata = {
  title: 'Privacy — Setia',
  description: 'What Setia stores, and for how long.',
};

export default async function PrivacyPage(): Promise<React.ReactElement> {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <header className="mb-6">
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <ShieldCheck className="h-6 w-6 text-emerald-600" aria-hidden /> Privacy
        </h1>
      </header>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">What we store</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>Voice notes are deleted immediately after transcription — the raw audio never survives a run (sandbox recordings never leave memory at all).</li>
          <li>Transcripts are stored <strong>redacted</strong>: IC numbers, phone numbers, bank details and personal names are replaced before storage.</li>
          <li>Quotes, versions, questions, approvals and payments — the numbers and dates of your jobs.</li>
          <li>An append-only audit trail of who did what, when.</li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">What we never store</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>IC numbers, phone numbers, bank details (rejected and redacted at input).</li>
          <li>Your clients&apos; contact details — Setia never messages clients (sends go only to the owner&apos;s linked chat, FR-14).</li>
          <li>Anything recorded in the public demo at <Link href="/cuba" className="underline">/cuba</Link> — the sandbox stores nothing.</li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Deletion</h2>
        <p className="text-sm text-slate-700">
          Job deletion (console → job menu) removes the job&apos;s audio, quotes and events immediately; workspace deletion (Settings → Danger
          zone) removes every object and row in the workspace. Both complete synchronously — nothing is kept beyond the deletion request.
        </p>
      </section>

      <footer className="border-t border-slate-200 pt-4 text-xs text-slate-500">
        <Link href="/" className="underline">← Setia</Link>
      </footer>
    </main>
  );
}
