import Link from 'next/link';

/**
 * Landing page placeholder — full landing (Hero, PainStrip, HowItWorks, AIvsCode,
 * OneEngine, Privacy, Footer) is task B80. This minimal version exists so the
 * scaffold serves `/` (B05 done-when).
 */
export default function LandingPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6 text-center">
      <h1 className="text-4xl font-bold tracking-tight">Setia</h1>
      <p className="max-w-xl text-lg text-muted-foreground">
        Anda urus show, Setia urus kertas. You run the show. Setia runs the paperwork.
      </p>
      <div className="flex gap-4">
        <Link
          href="/cuba"
          className="rounded-md bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
        >
          Cuba Setia
        </Link>
        <Link
          href="/bukti"
          className="rounded-md border border-border px-6 py-3 text-sm font-semibold"
        >
          Lihat bukti
        </Link>
      </div>
    </main>
  );
}
