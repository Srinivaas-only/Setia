/**
 * diff.ts — diffQuotes (TECH §5.6).
 *
 * Index both line arrays by key: key only in after → added; only in before →
 * removed; in both → compare fields; any difference → changed.
 * Lines ordered: removed, changed, added (each in before/after line order).
 * Totals: every *_sen field of QuoteTotals with delta = after − before.
 * Crew: person-days = quantity × (show_days + rehearsal_days).
 * Summary: up to 4 most significant (by |amount_delta|) line phrases +
 * rehearsal day change + balance delta.
 */

import type { QuoteLine, QuoteResult, QuoteTotals } from './types';
import { formatRM } from './money';

export type LineDelta = {
  key: string;
  name: string;
  before: QuoteLine | null;
  after: QuoteLine | null;
  change: 'added' | 'removed' | 'changed';
  fields: (
    | 'quantity'
    | 'days'
    | 'hours'
    | 'pax'
    | 'unit_rate_sen'
    | 'tier_label'
    | 'amount_sen'
    | 'discount_sen'
  )[];
  amount_delta_sen: number;
};

export type QuoteDiff = {
  lines: LineDelta[];
  unchanged_count: number;
  totals: Record<keyof QuoteTotals & `${string}_sen`, { before: number; after: number; delta: number }>;
  dates: { show_before: string[]; show_after: string[]; rehearsal_before: string[]; rehearsal_after: string[] };
  gear: { code: string; name: string; before: number; after: number; delta: number }[]; // only delta ≠ 0
  crew: { code: string; name: string; before_person_days: number; after_person_days: number; delta: number }[];
  capacity_new_clashes: string[]; // inventory codes clashing in after but not before
  summary: string;
  summary_ms: string;
};

const COMPARE_FIELDS = [
  'quantity',
  'days',
  'hours',
  'pax',
  'unit_rate_sen',
  'tier_label',
  'amount_sen',
  'discount_sen',
] as const;

export function diffQuotes(before: QuoteResult, after: QuoteResult): QuoteDiff {
  // ---- lines ----
  const beforeByKey = new Map(before.lines.map((l) => [l.key, l]));
  const afterByKey = new Map(after.lines.map((l) => [l.key, l]));

  const removed: LineDelta[] = [];
  const changed: LineDelta[] = [];
  const added: LineDelta[] = [];
  let unchanged_count = 0;

  for (const [key, b] of beforeByKey) {
    const a = afterByKey.get(key);
    if (!a) {
      removed.push({
        key,
        name: b.name,
        before: b,
        after: null,
        change: 'removed',
        fields: [],
        amount_delta_sen: -b.amount_sen,
      });
      continue;
    }
    const fields = COMPARE_FIELDS.filter((f) => !Object.is(b[f], a[f]));
    if (fields.length === 0) {
      unchanged_count++;
    } else {
      changed.push({
        key,
        name: a.name,
        before: b,
        after: a,
        change: 'changed',
        fields: [...fields],
        amount_delta_sen: a.amount_sen - b.amount_sen,
      });
    }
  }

  for (const [key, a] of afterByKey) {
    if (!beforeByKey.has(key)) {
      added.push({
        key,
        name: a.name,
        before: null,
        after: a,
        change: 'added',
        fields: [],
        amount_delta_sen: a.amount_sen,
      });
    }
  }

  const lines = [...removed, ...changed, ...added];

  // ---- totals ----
  const totalKeys: (keyof QuoteTotals & `${string}_sen`)[] = [
    'subtotal_sen',
    'discount_total_sen',
    'taxable_sen',
    'tax_sen',
    'total_sen',
    'deposit_required_sen',
    'amount_paid_sen',
    'deposit_outstanding_sen',
    'balance_due_sen',
  ];
  const totals = {} as QuoteDiff['totals'];
  for (const k of totalKeys) {
    const b = before.totals[k];
    const a = after.totals[k];
    totals[k] = { before: b, after: a, delta: a - b };
  }

  // ---- gear (quantity by code, only delta ≠ 0) ----
  const gearBefore = new Map(before.gear_list.map((g) => [g.code, g]));
  const gearAfter = new Map(after.gear_list.map((g) => [g.code, g]));
  const gearCodes = new Set([...gearBefore.keys(), ...gearAfter.keys()]);
  const gear: QuoteDiff['gear'] = [];
  for (const code of gearCodes) {
    const b = gearBefore.get(code)?.quantity ?? 0;
    const a = gearAfter.get(code)?.quantity ?? 0;
    if (a !== b) {
      gear.push({
        code,
        name: (gearAfter.get(code) ?? gearBefore.get(code))!.name,
        before: b,
        after: a,
        delta: a - b,
      });
    }
  }

  // ---- crew (person-days) ----
  const crewBefore = new Map(before.crew_list.map((c) => [c.code, c]));
  const crewAfter = new Map(after.crew_list.map((c) => [c.code, c]));
  const crewCodes = new Set([...crewBefore.keys(), ...crewAfter.keys()]);
  const crew: QuoteDiff['crew'] = [];
  for (const code of crewCodes) {
    const b = crewBefore.get(code);
    const a = crewAfter.get(code);
    const bDays = b ? b.quantity * (b.show_days + b.rehearsal_days) : 0;
    const aDays = a ? a.quantity * (a.show_days + a.rehearsal_days) : 0;
    if (aDays !== bDays) {
      crew.push({
        code,
        name: (a ?? b)!.name,
        before_person_days: bDays,
        after_person_days: aDays,
        delta: aDays - bDays,
      });
    }
  }

  // ---- capacity new clashes ----
  const beforeClashes = new Set(
    (before.capacity?.rows ?? []).filter((r) => r.status === 'clash').map((r) => r.inventory_code),
  );
  const afterClashes = new Set(
    (after.capacity?.rows ?? []).filter((r) => r.status === 'clash').map((r) => r.inventory_code),
  );
  const capacity_new_clashes = [...afterClashes].filter((c) => !beforeClashes.has(c));

  // ---- summary ----
  const summary = buildSummary(lines, before, after);
  const summary_ms = buildSummaryMs(lines, before, after);

  return {
    lines,
    unchanged_count,
    totals,
    dates: {
      show_before: before.show_dates,
      show_after: after.show_dates,
      rehearsal_before: before.rehearsal_dates,
      rehearsal_after: after.rehearsal_dates,
    },
    gear,
    crew,
    capacity_new_clashes,
    summary,
    summary_ms,
  };
}

// ---- summary builders ----

function linePhrase(delta: LineDelta): { text: string; amount: number } {
  const sign = delta.amount_delta_sen > 0 ? '+' : '−';
  const qty =
    delta.change === 'removed'
      ? (delta.before?.quantity ?? 0)
      : delta.change === 'added'
        ? (delta.after?.quantity ?? 0)
        : (delta.after?.quantity ?? delta.before?.quantity ?? 0);

  // Rehearsal lines: "+N rehearsal days"
  if ((delta.key === 'REH:equipment' || delta.key === 'REH:crew') && delta.change === 'added') {
    return { text: `+${delta.after?.quantity ?? 0} rehearsal days`, amount: delta.amount_delta_sen };
  }

  // Item lines: "±N Name"
  const name = delta.after?.name ?? delta.before?.name ?? delta.key;
  return { text: `${sign}${qty} ${name}`, amount: Math.abs(delta.amount_delta_sen) };
}

function buildSummary(lines: LineDelta[], before: QuoteResult, after: QuoteResult): string {
  const changed = lines.filter((l) => l.change !== 'changed');
  if (changed.length === 0 && lines.length === 0) return 'No changes';

  const phrases = changed
    .map(linePhrase)
    // Most significant first by |amount|, but summary must dedupe the two
    // rehearsal lines into ONE "+N rehearsal days" entry (they share the
    // same day count).
    .filter((p, i, arr) => arr.findIndex((q) => q.text === p.text) === i)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 4)
    .map((p) => p.text);

  const balanceDelta = after.totals.balance_due_sen - before.totals.balance_due_sen;
  const parts = [...phrases];
  if (balanceDelta !== 0) {
    parts.push(`balance due ${signedRM(balanceDelta)}`);
  }
  return parts.join(', ');
}

function buildSummaryMs(lines: LineDelta[], before: QuoteResult, after: QuoteResult): string {
  const changed = lines.filter((l) => l.change !== 'changed');
  if (changed.length === 0 && lines.length === 0) return 'Tiada perubahan';

  const phrases = changed
    .map((delta) => {
      const p = linePhrase(delta);
      if (delta.key === 'REH:equipment' || delta.key === 'REH:crew') {
        return { text: `+${delta.after?.quantity ?? 0} hari raptai`, amount: p.amount };
      }
      return p;
    })
    .filter((p, i, arr) => arr.findIndex((q) => q.text === p.text) === i)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 4)
    .map((p) => p.text);

  const balanceDelta = after.totals.balance_due_sen - before.totals.balance_due_sen;
  const parts = [...phrases];
  if (balanceDelta !== 0) {
    parts.push(`baki perlu dibayar ${signedRM(balanceDelta)}`);
  }
  return parts.join(', ');
}

function signedRM(sen: number): string {
  return sen > 0 ? `+${formatRM(sen)}` : formatRM(sen);
}
