/**
 * lib/pipeline/tidy.ts — deterministic clean-up of what the model extracted,
 * before pricing: no invented dates, no phantom lines, sensible quantities,
 * and plain-language questions that quote the client's own words.
 */

import type { Ambiguity } from '@/lib/engine/ambiguities';
import type { Catalogue } from '@/lib/engine/types';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { ChangeOp } from '@/lib/domain/ops';

const SAYS_TODAY = /\b(today|tonight|hari ini|harini|malam ni|malam ini|petang ni)\b/i;
/** a "line" that is only a head-count phrase */
const ONLY_PAX = /^(dalam|lebih kurang|around|about|for|untuk|nak|ada)?\s*\d[\d,]*\s*(pax|orang|org|heads?|guests?|people|tetamu)\b.{0,12}$/i;
const ONLY_ASKING = /^(berapa|how much|quote|quotation|price|harga)( please| bro| boss)?\W*$/i;
const SETUP_DAY = /\b(set\s?-?up|rehearsal|raptai|load\s?-?in)\b/i;

/** Packages, flat charges and single-unit hires default to one. */
function defaultQuantity(spec: JobSpec, catalogue: Catalogue): JobSpec {
  return {
    ...spec,
    lines: spec.lines.map((l) => {
      const item = l.item_ref ? catalogue.items[l.item_ref] : undefined;
      if (!item || l.quantity !== null) return l;
      const single = item.is_package || item.unit_type === 'flat' || ['package', 'job', 'unit'].includes(item.unit_label);
      return single ? { ...l, quantity: 1 } : l;
    }),
  };
}

export function tidySpec(spec: JobSpec, catalogue: Catalogue, transcript: string, messageDate: string): JobSpec {
  const invented = spec.show_dates.length === 1 && spec.show_dates[0] === messageDate && !SAYS_TODAY.test(transcript) && !transcript.includes(messageDate);
  const opening = transcript.trim().toLowerCase();
  // not requests: a head count, "how much?", or the note's own opening sentence echoed back
  const phantom = (l: JobSpec['lines'][number]): boolean => {
    if (l.item_ref !== null) return false;
    const text = l.free_text.trim();
    const echo = text.length >= 30 && opening.startsWith(text.toLowerCase()) && /\b(pax|orang|20\d\d)\b/i.test(text);
    return ONLY_PAX.test(text) || ONLY_ASKING.test(text) || echo;
  };
  // a package listed twice is the same package heard twice
  const seen = new Set<string>();
  const lines = spec.lines.filter((l) => {
    if (phantom(l)) return false;
    if (!l.item_ref || !catalogue.items[l.item_ref]?.is_package || (l.quantity ?? 1) !== 1) return true;
    if (seen.has(l.item_ref)) return false;
    seen.add(l.item_ref);
    return true;
  });
  return defaultQuantity({ ...spec, lines, show_dates: invented ? [] : spec.show_dates }, catalogue);
}

/** "add a setup day" sometimes comes back as a new unknown item: it is a rehearsal-day change. */
export function tidyOps(ops: ChangeOp[], spec: JobSpec): ChangeOp[] {
  return ops.map((op) => {
    if (op.op !== 'add_line' || op.line.item_ref !== null || !SETUP_DAY.test(`${op.line.free_text} ${op.evidence}`)) return op;
    const dates = /\d{4}-\d{2}-\d{2}/.exec(`${op.line.free_text} ${op.evidence}`);
    return {
      op: 'set_rehearsal',
      count: spec.rehearsal_dates.length + (op.line.quantity ?? 1),
      dates: dates ? [...spec.rehearsal_dates, dates[0]] : null,
      evidence: op.evidence,
      confidence: op.confidence,
    };
  });
}

export const tidyAfterOps = defaultQuantity;

/** Question text built by code, so it is always readable and quotes the client. */
export function questionText(amb: Ambiguity, spec: JobSpec): string {
  const id = /^lines\[(\w+)\]/.exec(amb.field_path)?.[1];
  const line = spec.lines.find((l) => l.id === id);
  const said = line ? `"${line.free_text}"` : 'this';
  switch (amb.code) {
    case 'MISSING_SHOW_DATES':
      return 'Bila tarikh majlis? / When is the event date?';
    case 'MISSING_PAX':
      return 'Berapa pax? / How many pax?';
    case 'MISSING_SIZE':
      return `${said}: saiz yang mana? / Which size?`;
    case 'MISSING_QUANTITY':
      return `${said}: berapa unit? / How many?`;
    case 'ITEM_AMBIGUOUS':
      return `${said}: item yang mana? / Which item did they mean?`;
    case 'UNKNOWN_ITEM':
      return `${said} tiada dalam rate card. / Not in your rate card — pick the closest, or skip.`;
    default:
      return `${said}: boleh sahkan? / Please confirm.`;
  }
}
