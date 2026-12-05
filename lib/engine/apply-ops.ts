/**
 * apply-ops.ts — applyOps semantics (TECH §5.8).
 *
 * - add_line: assign id = 'l' + next_line_seq++, origin='change'.
 *   add_line with an item_ref already present as a requested line → rejected
 *   DUPLICATE_ITEM (the extractor rewrites add→update for "tambah lagi 2").
 * - remove_line by item_ref removes all requested lines with that code.
 *   Removing a companion-only item → rejected COMPANION_ONLY.
 * - set_rehearsal{count, dates:null} with placement before_show: the count
 *   days immediately before the first show date; assumption text appended
 *   ("Rehearsal on 12–13 Dec 2026 (days before show)"). Explicit dates are
 *   used as-is (validated disjoint from show dates).
 * - set_show_dates: replaces show dates; if rehearsal dates were auto-placed,
 *   they are re-placed relative to the new first date.
 * - Ops are applied in array order; invalid ops are collected in `rejected`.
 */

import type { Catalogue, RuleSet } from './types';
import type { JobSpec, LineRequest } from '../domain/jobspec';
import type { ChangeOp } from '../domain/ops';
import { addDays } from './dates';

const AUTO_REHEARSAL_MARK = '(days before show)';

export function applyOps(
  spec: JobSpec,
  ops: ChangeOp[],
  catalogue: Catalogue,
  rules: RuleSet,
): { spec: JobSpec; applied: ChangeOp[]; rejected: { op: ChangeOp; reason: string }[] } {
  let nextSeq = spec.next_line_seq;
  let lines: LineRequest[] = [...spec.lines];
  let show_dates = [...spec.show_dates];
  let rehearsal_dates = [...spec.rehearsal_dates];
  let assumptions = [...spec.assumptions];
  let autoRehearsal = spec.assumptions.some((a) => a.includes(AUTO_REHEARSAL_MARK));
  const applied: ChangeOp[] = [];
  const rejected: { op: ChangeOp; reason: string }[] = [];

  const placement = rules.rehearsal?.placement ?? 'before_show';

  const rePlaceRehearsal = (count: number) => {
    if (placement !== 'before_show' || show_dates.length === 0) return null;
    const first = show_dates[0]!;
    const dates: string[] = [];
    for (let i = count; i >= 1; i--) dates.push(addDays(first, -i));
    return dates;
  };

  const pushAutoAssumption = (dates: string[]) => {
    assumptions = assumptions.filter((a) => !a.includes(AUTO_REHEARSAL_MARK));
    assumptions.push(`Rehearsal on ${formatRehearsalDates(dates)} ${AUTO_REHEARSAL_MARK}`);
    autoRehearsal = true;
  };

  for (const op of ops) {
    switch (op.op) {
      case 'add_line': {
        const ref = op.line.item_ref;
        if (ref && lines.some((l) => l.item_ref === ref)) {
          rejected.push({ op, reason: 'DUPLICATE_ITEM' });
          continue;
        }
        lines.push({
          ...op.line,
          id: `l${nextSeq++}`,
          origin: 'change',
        });
        applied.push(op);
        break;
      }

      case 'remove_line': {
        const targetLineId = (op.target as { line_id?: string }).line_id;
        if (targetLineId !== undefined) {
          const before = lines.length;
          lines = lines.filter((l) => l.id !== targetLineId);
          if (lines.length === before) {
            // try matching by item_ref (unknown line_id path)
            rejected.push({ op, reason: 'UNKNOWN_TARGET' });
          } else {
            applied.push(op);
          }
        } else {
          const ref = (op.target as { item_ref?: string }).item_ref!;
          const has = lines.some((l) => l.item_ref === ref);
          const existsAsCompanion = Object.values(catalogue.items).some(
            (i) =>
              i.code !== ref &&
              i.companions.some((c) => c.code === ref),
          );
          if (!has) {
            if (existsAsCompanion) {
              rejected.push({ op, reason: 'COMPANION_ONLY' });
            } else {
              rejected.push({ op, reason: 'UNKNOWN_TARGET' });
            }
          } else {
            lines = lines.filter((l) => l.item_ref !== ref);
            applied.push(op);
          }
        }
        break;
      }

      case 'update_line': {
        const updLineId = (op.target as { line_id?: string }).line_id;
        const updItemRef = (op.target as { item_ref?: string }).item_ref;
        const idx =
          updLineId !== undefined
            ? lines.findIndex((l) => l.id === updLineId)
            : lines.findIndex((l) => l.item_ref === updItemRef);
        if (idx === -1) {
          rejected.push({ op, reason: 'UNKNOWN_TARGET' });
          continue;
        }
        lines[idx] = { ...lines[idx]!, ...op.set };
        applied.push(op);
        break;
      }

      case 'set_show_dates': {
        show_dates = [...op.dates].sort();
        // Re-place auto rehearsal relative to the new first date
        if (autoRehearsal && rehearsal_dates.length > 0) {
          const count = rehearsal_dates.length;
          const re = rePlaceRehearsal(count);
          if (re) {
            rehearsal_dates = re;
            pushAutoAssumption(re);
          }
        }
        applied.push(op);
        break;
      }

      case 'set_rehearsal': {
        if (op.dates !== null) {
          // Explicit dates: validated disjoint from show dates
          const clash = op.dates.some((d) => show_dates.includes(d));
          if (clash) {
            rejected.push({ op, reason: 'REHEARSAL_OVERLAPS_SHOW' });
            continue;
          }
          rehearsal_dates = [...op.dates].sort();
          autoRehearsal = false;
          assumptions = assumptions.filter((a) => !a.includes(AUTO_REHEARSAL_MARK));
        } else {
          const re = rePlaceRehearsal(op.count);
          if (re) {
            rehearsal_dates = re;
            pushAutoAssumption(re);
          } else {
            // No show dates to anchor on: cannot auto-place
            if (show_dates.length === 0) {
              rejected.push({ op, reason: 'NO_SHOW_DATES' });
              continue;
            }
            rehearsal_dates = [];
          }
        }
        applied.push(op);
        break;
      }

      case 'set_pax': {
        // handled by caller via spec copy — mutate here
        spec = { ...spec, pax: op.pax };
        applied.push(op);
        break;
      }

      case 'set_venue': {
        spec = { ...spec, venue: op.venue };
        applied.push(op);
        break;
      }

      case 'set_hours_per_day': {
        spec = { ...spec, hours_per_day: op.hours };
        applied.push(op);
        break;
      }

      case 'set_flag': {
        spec = { ...spec, flags: { ...spec.flags, [op.flag]: op.value } };
        applied.push(op);
        break;
      }

      case 'note': {
        assumptions = [...assumptions, op.text];
        applied.push(op);
        break;
      }

      case 'set_discount': {
        spec = { ...spec, discount: op.discount };
        applied.push(op);
        break;
      }
    }
  }

  const result: JobSpec = {
    ...spec,
    lines,
    show_dates,
    rehearsal_dates,
    assumptions,
    next_line_seq: Math.max(nextSeq, ...lines.map((l) => Number(l.id.slice(1)) + 1), 1),
  };

  return { spec: result, applied, rejected };
}

/** "Rehearsal on 12–13 Dec 2026" formatting (§5.8). */
function formatRehearsalDates(dates: string[]): string {
  if (dates.length === 0) return '';
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const [y1, m1, d1] = first.split('-') as [string, string, string];
  const [y2, m2, d2] = last.split('-') as [string, string, string];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // ISO months are 01–12 (Zod-validated), so the index is always in range.
  const month = (m: string) => monthNames[Number(m) - 1]!;
  if (dates.length === 1) {
    return `${Number(d1)} ${month(m1)} ${y1}`;
  }
  if (y1 === y2 && m1 === m2) {
    return `${Number(d1)}–${Number(d2)} ${month(m1)} ${y1}`;
  }
  return `${Number(d1)} ${month(m1)}–${Number(d2)} ${month(m2)} ${y2}`;
}
