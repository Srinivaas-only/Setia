/**
 * companions.ts — expandCompanions (TECH §5.3 step 4).
 *
 * Rules from the spec:
 * - For each resolved line (in spec order) and each companion c of its item:
 *   per_job: contribution c.qty ?? 1
 *   per_unit: (c.qty ?? 1) × parent.quantity
 *   per_pax: ceil(pax / c.ratio) where pax = spec.pax (skip with warning if null)
 * - Merge by code: qty = max(max(per_job contributions), sum(per_unit contributions),
 *   max(per_pax contributions)). parent_codes collects parents.
 * - If the spec already contains a REQUESTED line with that code, the requested
 *   line wins and no companion line is emitted.
 * - Companions are NEVER stored in the spec; re-derived on every pricing
 *   (removing follow-spots removes their operators automatically).
 * - Companions do not chain (a companion's own companions are ignored).
 * - Companion days = show_days.
 */

import type { Catalogue, ResolvedLine, Warning } from './types';
import type { JobSpec } from '../domain/jobspec';

export function expandCompanions(
  lines: ResolvedLine[],
  spec: JobSpec,
  catalogue: Catalogue,
): { companions: ResolvedLine[]; warnings: Warning[] } {
  const warnings: Warning[] = [];

  // Companion items that already exist as REQUESTED lines are suppressed.
  const requestedCodes = new Set(lines.filter((l) => l.origin === 'requested').map((l) => l.item.code));

  // per-code aggregation
  const perJob = new Map<string, { qty: number; parents: Set<string> }>();
  const perUnit = new Map<string, { qty: number; parents: Set<string> }>();
  const perPax = new Map<string, { qty: number; parents: Set<string> }>();

  for (const line of lines) {
    // Chaining is ignored: only companions of REQUESTED lines are expanded?
    // No — spec says "for each resolved line (in spec order)". Companion lines
    // are produced after, and their own companions are ignored by construction
    // (we iterate over the input lines only, never over our own output).
    for (const c of line.item.companions) {
      const item = catalogue.items[c.code];
      if (!item) continue; // unknown companion code: skip silently (data error)
      if (requestedCodes.has(c.code)) continue; // requested line wins

      switch (c.mode) {
        case 'per_job': {
          const qty = c.qty ?? 1;
          const cur = perJob.get(c.code) ?? { qty: 0, parents: new Set<string>() };
          // "max(per_job contributions)" across lines
          cur.qty = Math.max(cur.qty, qty);
          cur.parents.add(line.item.code);
          perJob.set(c.code, cur);
          break;
        }
        case 'per_unit': {
          const qty = (c.qty ?? 1) * line.quantity;
          const cur = perUnit.get(c.code) ?? { qty: 0, parents: new Set<string>() };
          cur.qty += qty;
          cur.parents.add(line.item.code);
          perUnit.set(c.code, cur);
          break;
        }
        case 'per_pax': {
          if (spec.pax === null) {
            warnings.push({
              code: 'COMPANION_MISSING_PAX',
              severity: 'warn',
              message: `Cannot add ${item.name} automatically: pax is unknown.`,
              message_ms: `Tidak dapat tambah ${item.name} secara automatik: bilangan pax tidak diketahui.`,
            });
            break;
          }
          const ratio = c.ratio ?? 1;
          const qty = Math.ceil(spec.pax / ratio);
          const cur = perPax.get(c.code) ?? { qty: 0, parents: new Set<string>() };
          cur.qty = Math.max(cur.qty, qty);
          cur.parents.add(line.item.code);
          perPax.set(c.code, cur);
          break;
        }
      }
    }
  }

  const showDays = Math.max(1, spec.show_dates.length);

  const codes = new Set([...perJob.keys(), ...perUnit.keys(), ...perPax.keys()]);
  const companions: ResolvedLine[] = [];

  for (const code of codes) {
    const item = catalogue.items[code]!;
    const job = perJob.get(code);
    const unit = perUnit.get(code);
    const pax = perPax.get(code);

    const qty = Math.max(
      job?.qty ?? 0,
      unit?.qty ?? 0,
      pax?.qty ?? 0,
    );

    const parents = new Set<string>();
    for (const m of [job, unit, pax]) {
      if (m) for (const p of m.parents) parents.add(p);
    }

    companions.push({
      item,
      spec_line_id: null,
      origin: 'companion',
      quantity: qty,
      days: showDays,
      hours: null, // companion lines are never per-hour (§5.3 step 4)
      pax: null,
      size: null,
      parent_codes: [...parents],
    });
  }

  return { companions, warnings };
}
