/**
 * lib/pipeline/client-reply.ts — the message the owner forwards to the client
 * after approving. Written in the owner's voice, built from the engine's own
 * numbers (never from an AI's), so every amount matches the PDF exactly.
 */

import { formatRM } from '@/lib/engine/money';
import type { QuoteDiff } from '@/lib/engine/diff';
import type { QuoteResult } from '@/lib/engine/types';
import type { JobSpec } from '@/lib/domain/jobspec';

export type Stage = { label: string; bps: number; client_label?: string };

export type ClientReplyInput = {
  company: string;
  signOff?: string;
  spec: JobSpec;
  result: QuoteResult;
  version: number;
  link: string | null;
  stages?: Stage[];
  categoryLabels?: Record<string, string>;
  /** set on a revised quote: what changed since the version the client last saw */
  diff?: QuoteDiff | null;
};

const day = (d: string): string =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

/** "Wireless handheld mic (Shure ULX-D)" → "Wireless handheld mic" */
const plain = (name: string): string => name.replace(/\s*\([^)]*\)/g, '').trim();

const join = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** What the client is getting, by category, naming the main gear — no internal cost lines. */
function covers(result: QuoteResult, labels: Record<string, string>): string {
  const gear = new Map<string, { name: string; amount: number }[]>();
  let support = false;
  for (const l of result.lines) {
    if (l.kind !== 'item') continue;
    // only categories the company labels as gear; crew, meals and transport are summed up as "our crew…"
    if (!result.gear_list.some((g) => g.code === l.item_code) || /transport|welfare|meal|crew/i.test(`${l.category} ${labels[l.category] ?? ''}`)) {
      support = true;
      continue;
    }
    gear.set(l.category, [...(gear.get(l.category) ?? []), { name: plain(l.name), amount: l.amount_sen }]);
  }
  const parts = [...gear.entries()].map(([cat, items]) => {
    const top = items.sort((a, b) => b.amount - a.amount).slice(0, 2).map((x) => x.name);
    const label = labels[cat] ?? cat;
    // "Audio" → "audio", but keep labels that start with an acronym as written
    const lead = /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
    return `${lead} (${join(top)})`;
  });
  if (support) parts.push('our crew, transport and setup');
  return join(parts);
}

/** "2 more wireless handheld mic", "a setup day on Fri, 18 Dec 2026", "a RM2,000.00 discount" */
function changes(diff: QuoteDiff): string[] {
  const out: string[] = [];
  const setupBefore = diff.dates.rehearsal_before.length;
  const setupAfter = diff.dates.rehearsal_after.length;
  if (diff.dates.show_before.join() !== diff.dates.show_after.join()) out.push(`the date moved to ${diff.dates.show_after.map(day).join(' & ')}`);
  if (setupAfter > setupBefore) {
    const added = diff.dates.rehearsal_after.filter((d) => !diff.dates.rehearsal_before.includes(d));
    out.push(`${setupAfter - setupBefore === 1 ? 'a setup day' : `${setupAfter - setupBefore} setup days`}${added.length ? ` on ${added.map(day).join(' & ')}` : ''}`);
  }
  if (setupAfter < setupBefore) out.push(`${setupBefore - setupAfter === 1 ? 'one setup day' : `${setupBefore - setupAfter} setup days`} removed`);
  for (const l of diff.lines) {
    const line = (l.after ?? l.before)!;
    if (line.kind !== 'item') continue;
    const name = plain(l.name).toLowerCase();
    if (l.change === 'added') out.push(`${l.after!.quantity > 1 ? `${l.after!.quantity} × ` : ''}${name} added`);
    else if (l.change === 'removed') out.push(`${name} removed`);
    else if (l.before!.quantity !== l.after!.quantity) {
      const d = l.after!.quantity - l.before!.quantity;
      const many = Math.abs(d) > 1 && !name.endsWith('s') ? `${name}s` : name;
      out.push(d > 0 ? `${d} more ${many}` : `${-d} fewer ${many}`);
    }
  }
  const discount = diff.totals.discount_total_sen;
  if (discount.delta !== 0 && setupBefore === setupAfter) out.push(discount.after > 0 ? `a ${formatRM(discount.after)} discount` : 'the discount removed');
  return out.slice(0, 6);
}

export function clientReply(i: ClientReplyInput): string {
  const t = i.result.totals;
  const what = i.spec.event_type ? `your ${i.spec.event_type.toLowerCase()}` : 'your event';
  const where = i.spec.venue ? ` at ${i.spec.venue.label}` : '';
  const when = i.spec.show_dates.length ? ` on ${i.spec.show_dates.map(day).join(' & ')}` : '';
  const pax = i.spec.pax ? ` (${i.spec.pax.toLocaleString('en-US')} pax)` : '';
  const paid = t.amount_paid_sen;

  // instalments in the client's terms; the first is the deposit that confirms the date
  const stages = i.stages ?? [];
  const amounts: number[] = [];
  let left = t.total_sen - t.deposit_required_sen;
  stages.forEach((s, n) => {
    if (n === 0) {
      amounts.push(t.deposit_required_sen);
      return;
    }
    const a = n === stages.length - 1 ? left : Math.min(left, Math.round((t.total_sen * s.bps) / 10000));
    left -= a;
    amounts.push(a);
  });
  const plan = stages.map((s, n) => `• ${s.bps / 100}% ${s.client_label ?? s.label.toLowerCase()}: ${formatRM(amounts[n]!)}`);

  const lines: string[] = [];
  if (i.diff) {
    const changed = changes(i.diff);
    lines.push(`Hi! Here's the updated quotation (v${i.version}) for ${what}${where}${when}.`);
    if (changed.length) lines.push('', `What's changed: ${join(changed)}.`);
    lines.push('', `New total: ${formatRM(t.total_sen)} (including SST)`);
    if (paid > 0) {
      lines.push(`Received so far: ${formatRM(paid)} — thank you!`, `Balance: ${formatRM(t.balance_due_sen)}`);
      if (paid < t.deposit_required_sen) lines.push('', `With the changes, the deposit is now ${formatRM(t.deposit_required_sen)}, so ${formatRM(t.deposit_required_sen - paid)} more keeps your date confirmed.`);
    } else if (plan.length) lines.push('', 'Payment:', ...plan);
    else lines.push(`Deposit to confirm your date: ${formatRM(t.deposit_required_sen)}`);
  } else {
    const covered = covers(i.result, i.categoryLabels ?? {});
    lines.push(`Hi! Thank you for considering ${i.company} 🙏`, '', `Here's our quotation for ${what}${where}${when}${pax}:`, '', `Total: ${formatRM(t.total_sen)} (including SST)`);
    if (covered) lines.push('', `It covers ${covered}.`);
    lines.push('', ...(plan.length ? ['Payment:', ...plan] : [`Deposit to confirm your date: ${formatRM(t.deposit_required_sen)}`]));
  }
  lines.push('', i.link ? `The full quotation is attached as a PDF, or you can view it here: ${i.link}` : 'The full quotation is attached as a PDF.');
  lines.push(i.diff ? 'Let us know if this looks right!' : 'Happy to adjust anything — just let us know!');
  if (i.signOff) lines.push('', i.signOff);
  return lines.join('\n');
}
