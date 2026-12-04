/**
 * app/console/layout.tsx — console shell (TECH §8.3, B45).
 * Left nav (Inbox, Audit, Rate card, Inventory, Settings), workspace
 * switcher placeholder (memberships), lang cookie toggle. The New note
 * button + sheet lands with B46.
 */

import Link from 'next/link';
import { getDict } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const t = await getDict();

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* left nav */}
      <nav className="hidden w-56 shrink-0 border-r border-slate-200 bg-white p-4 md:block">
        <div className="mb-6 px-2 text-lg font-bold text-slate-900">Setia</div>
        <ul className="space-y-1">
          <li>
            <Link href="/console" className="block rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
              {t.nav.inbox}
            </Link>
          </li>
          <li>
            <Link href="/console/audit" className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
              {t.nav.audit}
            </Link>
          </li>
          <li>
            <Link href="/console/ratecard" className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
              {t.nav.ratecard}
            </Link>
          </li>
          <li>
            <Link href="/console/inventory" className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
              {t.nav.inventory}
            </Link>
          </li>
          <li>
            <Link href="/console/settings" className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
              {t.nav.settings}
            </Link>
          </li>
        </ul>
      </nav>
      {/* main */}
      <main className="flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
