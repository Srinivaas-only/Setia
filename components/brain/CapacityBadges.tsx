/**
 * components/brain/CapacityBadges.tsx — stage 6 Check (TECH §9.1): badges
 * flip in per inventory item (ok green / tight grey / clash red pulse);
 * clash items also show the shortfall sentence. 300 ms per badge.
 */

'use client';

import type { CapacityReport } from '@/lib/engine/types';

const STATUS_STYLES: Record<string, string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  tight: 'bg-slate-200 text-slate-700',
  tentative_conflict: 'bg-amber-100 text-amber-800',
  clash: 'bg-red-100 text-red-700 animate-pulse',
};

export function CapacityBadges({ report }: { report: CapacityReport }): React.ReactElement {
  if (report.items.length === 0) return <p className="text-sm text-slate-500">—</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {report.items.map((item, i) => (
          <span
            key={`${item.inventory_code}-${i}`}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${STATUS_STYLES[item.worst_status] ?? STATUS_STYLES.ok}`}
            style={{ animation: 'brain-badge-flip 260ms ease-out both', animationDelay: `${i * 300}ms` }}
          >
            {item.name}
          </span>
        ))}
      </div>
      {report.items
        .filter((item) => item.worst_status === 'clash')
        .map((item) => (
          <p key={`clash-${item.inventory_code}`} className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {item.message}
          </p>
        ))}
    </div>
  );
}
