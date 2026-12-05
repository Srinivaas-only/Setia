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
    <div className="flex min-h-screen flex-col bg-slate-50 md:flex-row">
      <nav className="shrink-0 border-b border-slate-200 bg-white p-3 md:w-56 md:border-b-0 md:border-r md:p-4">
        <div className="mb-2 px-2 text-lg font-bold text-slate-900 md:mb-6">Setia</div>
        <ul className="flex gap-1 overflow-x-auto md:block md:space-y-1">
          {(
            [
              ['/console', t.nav.inbox],
              ['/console/audit', t.nav.audit],
              ['/console/ratecard', t.nav.ratecard],
              ['/console/inventory', t.nav.inventory],
              ['/console/settings', t.nav.settings],
            ] as const
          ).map(([href, label]) => (
            <li key={href} className="shrink-0">
              <Link href={href} className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
                {label}
              </Link>
            </li>
          ))}
          <li className="shrink-0">
            <form action="/auth/signout" method="post">
              <button type="submit" className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-100">
                Log keluar / Sign out
              </button>
            </form>
          </li>
        </ul>
      </nav>
      {/* main */}
      <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
