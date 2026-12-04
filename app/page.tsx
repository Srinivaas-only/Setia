/**
 * app/page.tsx — landing page (TECH §8.1, B80). Static, no data fetching.
 * Hero (BM/EN tagline, CTAs Cuba Setia / Lihat bukti), PainStrip (4),
 * HowItWorks (5 steps), AIvsCode, OneEngine (AV ↔ caterer toggle over the
 * same receipt lines from the demo fixtures), Privacy, Footer. Setia's
 * own brand appears here and on /cuba /bukti only.
 */

import Link from 'next/link';
import { ArrowRight, Github, MessageSquareText, Play, Scale, ShieldCheck, Split, Video } from 'lucide-react';
import { getDict } from '@/lib/i18n';
import { formatRM } from '@/lib/engine/money';
import { demoAVCatalogue } from '@/lib/engine/__tests__/fixtures/demo-av';
import { demoDapurCatalogue } from '@/lib/engine/__tests__/fixtures/demo-dapur';

export const dynamic = 'force-static';

export default async function LandingPage(): Promise<React.ReactElement> {
  const t = await getDict();
  const L = t.landing;

  // OneEngine: first priced lines of each demo company (fixtures — static,
  // no DB; item codes derived from the catalogue, never literals)
  const avLine = Object.values(demoAVCatalogue.items).find((it) => it.unit_label === 'package' && it.tier_basis === 'pax');
  const dapurLine = Object.values(demoDapurCatalogue.items).find((it) => it.unit_label === 'per_pax');

  return (
    <main className="min-h-screen bg-white">
      {/* Hero */}
      <section className="mx-auto flex max-w-5xl flex-col items-center px-4 py-20 text-center md:py-28">
        <h1 className="text-4xl font-bold tracking-tight text-slate-900 md:text-5xl">Setia</h1>
        <p className="mt-4 max-w-xl text-lg text-slate-600">{L.heroTagline}</p>
        <p className="mt-1 max-w-xl text-lg text-slate-400">Anda urus show, Setia urus kertas.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/cuba"
            className="flex min-h-12 items-center gap-2 rounded-lg bg-slate-900 px-6 text-sm font-semibold text-white hover:bg-slate-800"
          >
            {L.heroCtaCuba} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <Link
            href="/bukti"
            className="flex min-h-12 items-center rounded-lg border border-slate-300 px-6 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {L.heroCtaBukti}
          </Link>
        </div>
      </section>

      {/* PainStrip */}
      <section className="border-y border-slate-100 bg-slate-50 py-14">
        <div className="mx-auto max-w-5xl px-4">
          <h2 className="mb-8 text-center text-2xl font-bold text-slate-900">{L.painTitle}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                [MessageSquareText, L.pain.manglish],
                [Split, L.pain.clash],
                [Scale, L.pain.change],
                [ShieldCheck, L.pain.chats],
              ] as const
            ).map(([Icon, p], i) => (
              <div key={i} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="mb-2 flex items-center gap-2">
                  <Icon className="h-5 w-5 text-slate-500" aria-hidden />
                  <h3 className="font-semibold text-slate-900">{p.title}</h3>
                </div>
                <p className="text-sm text-slate-600">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* HowItWorks */}
      <section className="mx-auto max-w-5xl px-4 py-14">
        <h2 className="mb-8 text-center text-2xl font-bold text-slate-900">{L.howTitle}</h2>
        <ol className="grid gap-4 md:grid-cols-5">
          {L.howSteps.map((step, i) => (
            <li key={i} className="rounded-xl border border-slate-200 p-4 text-center">
              <span className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">{i + 1}</span>
              <p className="text-sm text-slate-700">{step}</p>
            </li>
          ))}
        </ol>
        <p className="mt-6 text-center text-xs text-slate-400">
          <Link href="/cuba" className="inline-flex items-center gap-1 underline"><Play className="h-3.5 w-3.5" aria-hidden /> {L.heroCtaCuba}</Link>
        </p>
      </section>

      {/* AIvsCode */}
      <section className="border-y border-slate-100 bg-slate-50 py-14">
        <div className="mx-auto max-w-5xl px-4">
          <h2 className="mb-8 text-center text-2xl font-bold text-slate-900">{L.aiVsCodeTitle}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h3 className="mb-3 font-semibold text-slate-900">{L.aiColumn.title}</h3>
              <ul className="space-y-2 text-sm text-slate-600">
                {L.aiColumn.points.map((p) => <li key={p} className="flex gap-2"><span className="text-slate-400" aria-hidden>—</span>{p}</li>)}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h3 className="mb-3 font-semibold text-slate-900">{L.codeColumn.title}</h3>
              <ul className="space-y-2 text-sm text-slate-600">
                {L.codeColumn.points.map((p) => <li key={p} className="flex gap-2"><span className="text-slate-400" aria-hidden>—</span>{p}</li>)}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* OneEngine */}
      <section className="mx-auto max-w-5xl px-4 py-14">
        <h2 className="mb-2 text-center text-2xl font-bold text-slate-900">{L.oneEngineTitle}</h2>
        <p className="mb-8 text-center text-sm text-slate-500">{L.oneEngineBody}</p>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-6">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">{L.oneEngineAv}</h3>
            {avLine ? (
              <div className="flex justify-between text-sm tabular-nums">
                <span className="text-slate-600">{avLine.name}</span>
                <span className="font-medium text-slate-900">{formatRM(avLine.tiers[2]?.rate_sen ?? avLine.rate_sen)}</span>
              </div>
            ) : null}
          </div>
          <div className="rounded-xl border border-slate-200 p-6">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">{L.oneEngineDapur}</h3>
            {dapurLine ? (
              <div className="flex justify-between text-sm tabular-nums">
                <span className="text-slate-600">{dapurLine.name}</span>
                <span className="font-medium text-slate-900">{formatRM(dapurLine.rate_sen)}</span>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Privacy */}
      <section className="border-t border-slate-100 bg-slate-50 py-14">
        <div className="mx-auto max-w-3xl px-4">
          <h2 className="mb-6 text-center text-2xl font-bold text-slate-900">{L.privacyTitle}</h2>
          <ul className="space-y-3">
            {L.privacyPoints.map((p) => (
              <li key={p} className="flex items-start gap-2 text-sm text-slate-700">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> {p}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-center text-sm">
            <Link href="/privasi" className="underline text-slate-600 hover:text-slate-900">Full privacy note →</Link>
          </p>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 py-8">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-6 px-4 text-sm text-slate-500">
          <a href="https://github.com/Srinivaas-only/Setia" className="flex items-center gap-1 hover:text-slate-800">
            <Github className="h-4 w-4" aria-hidden /> {L.footerGithub}
          </a>
          <a href="#" className="flex items-center gap-1 hover:text-slate-800">
            <Video className="h-4 w-4" aria-hidden /> {L.footerVideo}
          </a>
          <span className="flex items-center gap-1">{L.footerBuiltWith}</span>
        </div>
      </footer>
    </main>
  );
}
