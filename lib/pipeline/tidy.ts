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
/** a date written into the words ("19th of December", "14hb Dis", "20/01/2027") */
const HAS_DATE = /\b\d{1,2}(st|nd|rd|th|hb)?\s*(of\s+)?(jan|feb|mar|mac|apr|may|mei|jun|jul|aug|ogo|sep|oct|okt|nov|dec|dis)[a-z]*\b|\b20\d\d\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i;
/** a spoken head count, including how speech recognition mangles "pax" */
const HEAD_COUNT = /\b(\d[\d,]*|hundred|thousand|ratus|ribu)\s*(pax|pecks|packs|pack|pass|paks|bucks|baht|bath|orang|people|guests|heads|tetamu)\b/i;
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

export type KnownVenue = { label: string; city?: string; aliases?: string[]; outstation?: boolean };

const squash = (v: string): string => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

/** Speech recognition mangles venue names ("Mytech", "my tech" for MITEC): snap to the company's own venue list. */
export function snapVenue(spec: JobSpec, venues: KnownVenue[]): JobSpec {
  if (!spec.venue || venues.length === 0) return spec;
  const heard = squash(spec.venue.label);
  const hit = venues.find((v) => [v.label, ...(v.aliases ?? [])].some((name) => {
    const n = squash(name);
    return n.length >= 4 && (heard === n || heard.startsWith(n) || heard.includes(n));
  }));
  if (!hit) return spec;
  const at = spec.title.toLowerCase().indexOf(spec.venue.label.toLowerCase());
  const title = at >= 0 ? `${spec.title.slice(0, at)}${hit.label}${spec.title.slice(at + spec.venue.label.length)}`.slice(0, 80) : spec.title;
  return {
    ...spec,
    title,
    venue: { label: hit.label, city: hit.city ?? spec.venue.city },
    flags: hit.outstation ? { ...spec.flags, outstation: true } : spec.flags,
  };
}

export function tidySpec(spec: JobSpec, catalogue: Catalogue, transcript: string, messageDate: string, venues: KnownVenue[] = []): JobSpec {
  const heardVenue = spec.venue?.label ?? '';
  spec = snapVenue(spec, venues);
  // every way this venue may appear in the words: as heard, as corrected, and its known mishearings
  const venueNames = [heardVenue, spec.venue?.label ?? '', ...(venues.find((v) => v.label === spec.venue?.label)?.aliases ?? [])]
    .map((v) => v.split(',')[0]!.trim().toLowerCase())
    .filter((v) => v.length >= 4);
  const invented = spec.show_dates.length === 1 && spec.show_dates[0] === messageDate && !SAYS_TODAY.test(transcript) && !transcript.includes(messageDate);
  const opening = transcript.trim().toLowerCase();
  // not requests: a head count, "how much?", or the note's own opening sentence echoed back
  const phantom = (l: JobSpec['lines'][number]): boolean => {
    if (l.item_ref !== null) return false;
    const text = l.free_text.trim();
    const echo = text.length >= 30 && opening.startsWith(text.toLowerCase()) && /\b(pax|orang|20\d\d)\b/i.test(text);
    // an unmatched phrase with no quantity that carries the date or head count is context, not an item
    const words = text.split(/\s+/).length;
    const namesVenue = words >= 3 && venueNames.some((v) => text.toLowerCase().includes(v));
    const bigNumber = spec.pax !== null && /\b(\d{3,}|\d{1,3},\d{3}|hundred|thousand|ratus|ribu)\b/i.test(text) && words <= 7;
    // "insurance company one dinner", "majlis kahwin": who and what the event is, not gear
    const describesEvent = words >= 3 && /\b(dinner|event|majlis|function|launch|wedding|kahwin|conference|seminar|company|syarikat|client|gala|party|annual|insurance|bank)\b/i.test(text);
    const context = l.quantity === null && (HAS_DATE.test(text) || HEAD_COUNT.test(text) || namesVenue || bigNumber || describesEvent);
    return ONLY_PAX.test(text) || ONLY_ASKING.test(text) || echo || context;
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

const plain = (v: string): string => ` ${v.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9.]+/g, ' ').replace(/s\b/g, '').trim()} `;

/** The catalogue item whose name or alias the words spell out (longest match wins). */
function namedItem(words: string, catalogue: Catalogue, codes: string[]): string | null {
  const text = plain(words);
  let best: { code: string; length: number } | null = null;
  for (const code of codes) {
    const item = catalogue.items[code];
    if (!item) continue;
    for (const name of [item.name, ...item.aliases]) {
      const n = plain(name);
      if (n.trim().length >= 3 && text.includes(n) && n.length > (best?.length ?? 0)) best = { code, length: n.length };
    }
  }
  return best?.code ?? null;
}

/**
 * Repairs for how models phrase changes:
 *  - "add a setup day" returned as a new unknown item is a rehearsal-day change;
 *  - "add 2 more mics" returned as a new unnamed item raises the existing line
 *    (or at least resolves to the catalogue item it names);
 *  - "add 2 more X" that the model dropped altogether is restored from the words.
 */
export function tidyOps(ops: ChangeOp[], spec: JobSpec, catalogue: Catalogue, transcript = ''): ChangeOp[] {
  const repaired = ops.map((op): ChangeOp => {
    if (op.op !== 'add_line' || op.line.item_ref !== null) return op;
    const words = `${op.line.free_text} ${op.evidence}`;
    // one sentence may ask for gear and a setup day at once: words that name gear stay gear
    if (SETUP_DAY.test(words) && !namedItem(op.line.free_text, catalogue, Object.keys(catalogue.items))) {
      const date = /\d{4}-\d{2}-\d{2}/.exec(words)?.[0];
      return {
        op: 'set_rehearsal',
        count: spec.rehearsal_dates.length + (op.line.quantity ?? 1),
        dates: date ? [...spec.rehearsal_dates, date] : null,
        evidence: op.evidence,
        confidence: op.confidence,
      };
    }
    const onJob = spec.lines.flatMap((l) => (l.item_ref ? [l.item_ref] : []));
    const code = namedItem(op.line.free_text, catalogue, onJob) ?? namedItem(op.line.free_text, catalogue, Object.keys(catalogue.items));
    if (!code) return op;
    const existing = spec.lines.find((l) => l.item_ref === code);
    if (existing && existing.quantity !== null && op.line.quantity !== null) {
      return { op: 'update_line', target: { line_id: existing.id }, set: { quantity: existing.quantity + op.line.quantity }, evidence: op.evidence, confidence: op.confidence };
    }
    return { ...op, line: { ...op.line, item_ref: code } };
  });
  return [...repaired, ...droppedAdditions(repaired, spec, catalogue, transcript)];
}

const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "add two more <words>" / "tambah lagi 2 <words>", up to the next "and" or punctuation */
const ADD_MORE = new RegExp(
  `(?<!\\b(?:don't|dont|not|no need to|jangan|tak payah)\\s)\\b(?:add|tambah)\\s+(?:lagi\\s+)?(\\d{1,3}|${COUNT_WORDS.join('|')})\\s+(?:(?:more|extra|lagi)\\s+)?((?:(?!\\b(?:and|dan|then)\\b)[a-z0-9' -]){3,60})`,
  'gi',
);

/** Quantities the words ask to add to a line already on the job, when no operation touches that line. */
function droppedAdditions(ops: ChangeOp[], spec: JobSpec, catalogue: Catalogue, transcript: string): ChangeOp[] {
  const out: ChangeOp[] = [];
  for (const [said, count, words] of transcript.matchAll(ADD_MORE)) {
    const code = namedItem(words!, catalogue, Object.keys(catalogue.items));
    const line = spec.lines.find((l) => l.item_ref === code);
    if (!code || !line || line.quantity === null) continue;
    const touched = [...ops, ...out].some((op) =>
      op.op === 'add_line' ? op.line.item_ref === code
      : op.op === 'update_line' || op.op === 'remove_line'
        ? ('line_id' in op.target ? op.target.line_id === line.id : op.target.item_ref === code)
        : false);
    if (touched) continue;
    const more = /^\d/.test(count!) ? Number(count) : COUNT_WORDS.indexOf(count!.toLowerCase()) + 1;
    if (more < 1) continue;
    out.push({ op: 'update_line', target: { line_id: line.id }, set: { quantity: line.quantity + more }, evidence: said.trim().slice(0, 120), confidence: 1 });
  }
  return out;
}

export const tidyAfterOps = defaultQuantity;

/** Question text built by code, so it is always readable and quotes the client. */
export function questionText(amb: Ambiguity, spec: JobSpec): string {
  const id = /^lines\[(\w+)\]/.exec(amb.field_path)?.[1];
  const line = spec.lines.find((l) => l.id === id);
  const said = line ? `"${line.free_text}"` : 'this';
  switch (amb.code) {
    case 'MISSING_SHOW_DATES':
      return 'What date is the event?';
    case 'MISSING_PAX':
      return 'How many pax?';
    case 'MISSING_SIZE':
      return `${said} — which size?`;
    case 'MISSING_QUANTITY':
      return `${said} — how many?`;
    case 'ITEM_AMBIGUOUS':
      return `For ${said} — which item did they mean?`;
    case 'UNKNOWN_ITEM':
      return `I heard ${said} but it's not on your rate card. Pick the closest item, or skip it.`;
    default:
      return `${said}: boleh sahkan? / Please confirm.`;
  }
}
