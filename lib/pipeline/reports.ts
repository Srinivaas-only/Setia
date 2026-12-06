/**
 * lib/pipeline/reports.ts — the owner's standing questions, answered from the
 * booking calendar and approved quotes (no AI): what is free on a date, what
 * is out now, last week's revenue and the six-week forecast, who to sub-rent
 * from, and recording a client payment (which can lock the date).
 *
 * Every figure is a sum of engine-computed integer sen.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { logEvent } from '@/lib/db/events';
import { applyBps, formatRM, parseRMInput } from '@/lib/engine/money';

export type PaymentStage = { label: string; bps: number };

type WsConfig = { payment_schedule?: PaymentStage[]; lock_date_on?: string; suppliers?: { name: string; category: string; contact?: string; note?: string }[] };

function rows<T>(res: { data: unknown; error: { message: string } | null }, what: string): T[] {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return (res.data ?? []) as T[];
}

export async function workspaceConfig(db: SupabaseClient, workspaceId: string): Promise<WsConfig> {
  const [ws] = rows<{ config: WsConfig | null }>(await db.from('workspaces').select('config').eq('id', workspaceId), 'config');
  return ws?.config ?? {};
}

/** Instalments: the first equals the engine's deposit, the last takes the remainder. */
export function paymentPlan(total_sen: number, deposit_sen: number, stages: PaymentStage[] | undefined): { label: string; amount_sen: number }[] {
  if (!stages || stages.length < 2) return [];
  let left = total_sen - deposit_sen;
  return stages.map((s, i) => {
    if (i === 0) return { label: s.label, amount_sen: deposit_sen };
    const amount = i === stages.length - 1 ? left : Math.min(left, applyBps(total_sen, s.bps));
    left -= amount;
    return { label: s.label, amount_sen: amount };
  });
}

export const planLines = (plan: { label: string; amount_sen: number }[]): string[] => plan.map((p) => `${p.label}: ${formatRM(p.amount_sen)}`);

// ---------------------------------------------------------------- dates

const iso = (d: Date): string => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));
export const todayIn = (timeZone = 'Asia/Kuala_Lumpur', now = new Date()): string => new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
export const humanDay = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mac: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, ogo: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dis: 12, dec: 12 };

/** "2026-12-19", "19 dec", "19 Disember 2026", "today", "esok"; null if unclear. */
export function parseDay(text: string, today: string): string | null {
  const t = text.trim().toLowerCase();
  if (t === '' || t === 'today' || t === 'hari ini') return today;
  if (t === 'tomorrow' || t === 'esok') return addDays(today, 1);
  if (t === 'lusa') return addDays(today, 2);
  const valid = (d: string): string | null => (!Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && iso(new Date(`${d}T00:00:00Z`)) === d ? d : null);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return valid(t);
  const m = /^(\d{1,2})[\s/-]+([a-z]+)\.?(?:[\s/-]+(\d{4}))?$/.exec(t);
  const month = m ? MONTHS[m[2]!.slice(0, 3)] : undefined;
  if (!m || !month) return null;
  const make = (y: number) => `${y}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  if (m[3]) return valid(make(Number(m[3])));
  const year = Number(today.slice(0, 4));
  return valid(make(year) < addDays(today, -30) ? make(year + 1) : make(year));
}

// ---------------------------------------------------------------- availability

type Booking = { id: string; label: string; start_date: string; end_date: string; status: 'tentative' | 'confirmed' };
type Alloc = { booking_id: string; inventory_item_id: string; quantity: number };
type Stock = { id: string; code: string; name: string; unit_label: string; quantity_owned: number; subrent_label: string | null };

async function onDay(db: SupabaseClient, workspaceId: string, day: string) {
  const bookings = rows<Booking>(
    await db.from('bookings').select('id, label, start_date, end_date, status').eq('workspace_id', workspaceId).neq('status', 'released').lte('start_date', day).gte('end_date', day),
    'bookings',
  );
  const allocs = bookings.length
    ? rows<Alloc>(
        await db.from('allocations').select('booking_id, inventory_item_id, quantity').eq('workspace_id', workspaceId).in('booking_id', bookings.map((b) => b.id)).lte('start_date', day).gte('end_date', day),
        'allocations',
      )
    : [];
  const stock = rows<Stock>(await db.from('inventory_items').select('id, code, name, unit_label, quantity_owned, subrent_label').eq('workspace_id', workspaceId).eq('active', true), 'inventory');
  return { bookings, allocs, stock };
}

/** Booking labels carry an anonymised client tag ("… (Client D)"); the owner doesn't need it in a summary. */
export const cleanLabel = (label: string): string => label.replace(/\s*\(Client [A-Z]{1,2}\d{0,3}\)\s*$/, '');
const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const whole = (sen: number): string => `RM${Math.round(sen / 100).toLocaleString('en-US')}`;

export async function availabilityReport(db: SupabaseClient, workspaceId: string, day: string, filter = ''): Promise<string> {
  const { bookings, allocs, stock } = await onDay(db, workspaceId, day);
  if (stock.length === 0) return 'No equipment list yet.';
  const usage = stock.map((s) => {
    const booked = allocs.filter((a) => a.inventory_item_id === s.id).reduce((n, a) => n + a.quantity, 0);
    return { ...s, booked, free: s.quantity_owned - booked };
  });
  const wanted = filter.trim().toLowerCase();
  const shown = usage
    .filter((u) => (wanted ? `${u.code} ${u.name}`.toLowerCase().includes(wanted) : u.booked > 0))
    .sort((a, b) => a.free / Math.max(1, a.quantity_owned) - b.free / Math.max(1, b.quantity_owned));
  const line = (u: (typeof usage)[number]): string => {
    if (u.free < 0) return `🔴 ${u.name}: overbooked by ${-u.free} — you own ${u.quantity_owned}${u.subrent_label ? `, get ${-u.free} from ${u.subrent_label}` : ''}`;
    if (u.free === 0) return `🔴 ${u.name}: none left (all ${u.quantity_owned} booked)${u.subrent_label ? ` — ask ${u.subrent_label}` : ''}`;
    const mark = u.free / u.quantity_owned < 0.3 ? '🟠' : '🟢';
    return `${mark} ${u.name}: ${u.free} of ${u.quantity_owned} free`;
  };
  const jobs = bookings.map((b) => `${cleanLabel(b.label)}${b.status === 'tentative' ? ' (not confirmed yet)' : ''}`);
  return [
    `📅 ${humanDay(day)} ${day.slice(0, 4)}`,
    bookings.length ? `${count(bookings.length, 'job')} booked: ${jobs.join('; ')}` : 'Nothing booked — all your gear is free.',
    '',
    ...(shown.length ? shown.slice(0, 20).map(line) : [wanted ? `I couldn't find "${filter}" in your gear list.` : '']),
    ...(shown.length > 20 ? [`…and ${count(shown.length - 20, 'more item')} partly booked`] : []),
  ].join('\n').trim();
}

export async function outReport(db: SupabaseClient, workspaceId: string, today: string): Promise<string> {
  const now = await onDay(db, workspaceId, today);
  const firm = now.bookings.filter((b) => b.status === 'confirmed');
  const names = new Map(now.stock.map((s) => [s.id, s.name]));
  const blocks = firm.map((b) => {
    const gear = now.allocs.filter((a) => a.booking_id === b.id).map((a) => `${a.quantity}× ${names.get(a.inventory_item_id) ?? 'item'}`);
    return `📦 ${cleanLabel(b.label)} — back ${humanDay(addDays(b.end_date, 1))}\n   ${gear.join(', ') || 'no tracked gear'}`;
  });
  const next = rows<Booking>(
    await db.from('bookings').select('id, label, start_date, end_date, status').eq('workspace_id', workspaceId).eq('status', 'confirmed').eq('start_date', addDays(today, 1)),
    'tomorrow',
  );
  return [
    firm.length ? `🚚 Out today (${humanDay(today)}): ${count(firm.length, 'job')}` : `🚚 Nothing is out today (${humanDay(today)}).`,
    ...blocks.flatMap((x) => ['', x]),
    ...(next.length ? ['', `Pack tonight for tomorrow: ${next.map((b) => cleanLabel(b.label)).join('; ')}`] : []),
  ].join('\n');
}

// ---------------------------------------------------------------- money

type JobMoney = { id: string; status: string; event_start: string | null; event_end: string | null; approved_version_id: string | null; current_version_id: string | null };

export async function moneyReport(db: SupabaseClient, workspaceId: string, today: string): Promise<string> {
  const from = addDays(today, -7);
  const until = addDays(today, 42);
  const jobs = rows<JobMoney>(
    await db.from('jobs').select('id, status, event_start, event_end, approved_version_id, current_version_id').eq('workspace_id', workspaceId).neq('status', 'cancelled').gte('event_end', from).lt('event_start', until),
    'jobs',
  );
  const ids = jobs.map((j) => j.approved_version_id ?? j.current_version_id).filter((v): v is string => v !== null);
  const versions = ids.length ? rows<{ id: string; total_sen: number }>(await db.from('quote_versions').select('id, total_sen').in('id', ids), 'versions') : [];
  const total = new Map(versions.map((v) => [v.id, Number(v.total_sen)]));
  const paid = jobs.length
    ? rows<{ job_id: string; amount_sen: number }>(await db.from('payments').select('job_id, amount_sen').in('job_id', jobs.map((j) => j.id)), 'payments')
    : [];
  const paidFor = (id: string) => paid.filter((p) => p.job_id === id).reduce((n, p) => n + Number(p.amount_sen), 0);
  const value = (j: JobMoney) => total.get(j.approved_version_id ?? j.current_version_id ?? '') ?? 0;
  const sum = (xs: JobMoney[]) => xs.reduce((n, j) => n + value(j), 0);

  const past = jobs.filter((j) => j.approved_version_id && j.status !== 'sent' && j.event_end! >= from && j.event_end! < today);
  const owed = past.reduce((n, j) => n + Math.max(0, value(j) - paidFor(j.id)), 0);
  const weeks = Array.from({ length: 6 }, (_, i) => {
    const a = addDays(today, i * 7);
    const b = addDays(a, 7);
    // "sent" marks a postponed or unconfirmed-resend job: not firm revenue
    const inWeek = jobs.filter((j) => j.event_start! >= a && j.event_start! < b && j.status !== 'sent');
    return { a, sure: inWeek.filter((j) => j.approved_version_id), maybe: inWeek.filter((j) => !j.approved_version_id) };
  });
  const cash = await cashflow(db, workspaceId, today);
  const sureTotal = weeks.reduce((n, w) => n + sum(w.sure), 0);
  const maybeTotal = weeks.reduce((n, w) => n + sum(w.maybe), 0);
  return [
    '💵 Cashflow',
    '',
    `✅ Collected: ${whole(cash.collected)}`,
    `⏳ Still owed on confirmed jobs: ${whole(cash.owed)} (${count(cash.owedJobs, 'job')})`,
    `📝 Quotes waiting for your approval: ${whole(cash.pipeline)} (${count(cash.pipelineJobs, 'quote')})`,
    '',
    past.length ? `Last 7 days: ${count(past.length, 'event')} worth ${whole(sum(past))}${owed > 0 ? ` — ${whole(owed)} of it still to collect` : ' — all paid'}.` : 'No events in the last 7 days.',
    '',
    'Coming up (next 6 weeks):',
    ...weeks.map((w) => {
      const sure = w.sure.length ? `${whole(sum(w.sure))} confirmed` : '';
      const maybe = w.maybe.length ? `${whole(sum(w.maybe))} still quoted` : '';
      return `• Week of ${humanDay(w.a).replace(/^\w+ /, '')}: ${[sure, maybe].filter(Boolean).join(', ') || 'nothing yet'}`;
    }),
    '',
    `Next 6 weeks in total: ${whole(sureTotal)} confirmed${maybeTotal ? `, plus ${whole(maybeTotal)} if the open quotes are accepted` : ''}.`,
  ].join('\n');
}

/** Money in, money owed and quotes waiting, across live (non-cancelled) jobs. */
export async function cashflow(db: SupabaseClient, workspaceId: string, today: string) {
  const jobs = rows<JobMoney>(
    await db.from('jobs').select('id, status, event_start, event_end, approved_version_id, current_version_id').eq('workspace_id', workspaceId).not('status', 'in', '(cancelled)'),
    'jobs',
  );
  const ids = [...new Set(jobs.flatMap((j) => [j.approved_version_id, j.current_version_id]).filter((v): v is string => v !== null))];
  const totals = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 200) {
    for (const v of rows<{ id: string; total_sen: number }>(await db.from('quote_versions').select('id, total_sen').in('id', ids.slice(i, i + 200)), 'versions')) totals.set(v.id, Number(v.total_sen));
  }
  const paid = rows<{ job_id: string; amount_sen: number }>(await db.from('payments').select('job_id, amount_sen').eq('workspace_id', workspaceId), 'payments');
  const live = new Set(jobs.map((j) => j.id));
  const paidFor = new Map<string, number>();
  for (const p of paid) if (live.has(p.job_id)) paidFor.set(p.job_id, (paidFor.get(p.job_id) ?? 0) + Number(p.amount_sen));
  let collected = 0, owed = 0, owedJobs = 0, pipeline = 0, pipelineJobs = 0;
  for (const j of jobs) {
    const got = paidFor.get(j.id) ?? 0;
    collected += got;
    if (j.approved_version_id && j.status !== 'sent') {
      const left = (totals.get(j.approved_version_id) ?? 0) - got;
      if (left > 0) {
        owed += left;
        owedJobs += 1;
      }
    } else if (!j.approved_version_id && j.current_version_id && (j.event_start ?? today) >= today) {
      pipeline += totals.get(j.current_version_id) ?? 0;
      pipelineJobs += 1;
    }
  }
  return { collected, owed, owedJobs, pipeline, pipelineJobs };
}

export async function supplierReport(db: SupabaseClient, workspaceId: string, category: string): Promise<string> {
  const list = (await workspaceConfig(db, workspaceId)).suppliers ?? [];
  if (list.length === 0) return 'No supplier list yet.';
  const wanted = category.trim().toLowerCase();
  const categories = [...new Set(list.map((s) => s.category))];
  const hits = list.filter((s) => s.category.toLowerCase().startsWith(wanted));
  if (!wanted || hits.length === 0) return `Which category? /supplier ${categories.join(' | ')}`;
  return [`Suppliers — ${hits[0]!.category} (call in this order)`, ...hits.map((s, i) => `${i + 1}. ${s.name}${s.contact ? ` — ${s.contact}` : ''}${s.note ? `\n   ${s.note}` : ''}`)].join('\n');
}

// ---------------------------------------------------------------- payments

/** Record money the client paid. Reaching the deposit confirms the booking. */
export async function recordPayment(
  db: SupabaseClient,
  input: { workspaceId: string; jobId: string; userId: string; amountText: string; today: string; source: 'real_user' | 'team_test' | 'seed' },
): Promise<string> {
  const [job] = rows<{ title: string; approved_version_id: string | null }>(
    await db.from('jobs').select('title, approved_version_id').eq('id', input.jobId).eq('workspace_id', input.workspaceId),
    'job',
  );
  if (!job?.approved_version_id) return 'Approve a quote for this job first.';
  const [v] = rows<{ total_sen: number; deposit_required_sen: number }>(
    await db.from('quote_versions').select('total_sen, deposit_required_sen').eq('id', job.approved_version_id),
    'version',
  );
  const before = rows<{ amount_sen: number }>(await db.from('payments').select('amount_sen').eq('job_id', input.jobId), 'payments').reduce((n, p) => n + Number(p.amount_sen), 0);
  const total = Number(v!.total_sen);
  const deposit = Number(v!.deposit_required_sen);
  const config = await workspaceConfig(db, input.workspaceId);

  let amount: number | null = 0;
  if (input.amountText.trim()) amount = parseRMInput(input.amountText.trim());
  else {
    // the next unpaid instalment
    const plan = paymentPlan(total, deposit, config.payment_schedule);
    const stages = plan.length ? plan : [{ label: '', amount_sen: deposit }, { label: '', amount_sen: total - deposit }];
    let running = 0;
    for (const s of stages) {
      running += s.amount_sen;
      if (running > before) {
        amount = running - before;
        break;
      }
    }
  }
  if (amount === null) return 'I could not read that amount. Try: /paid 5000';
  if (amount <= 0) return `Nothing outstanding — ${formatRM(before)} of ${formatRM(total)} received.`;
  const after = before + amount;
  if (after > total) return `That is more than the balance (${formatRM(total - before)}). Not recorded.`;

  const ins = await db.from('payments').insert({
    workspace_id: input.workspaceId,
    job_id: input.jobId,
    amount_sen: amount,
    kind: before === 0 ? 'deposit' : after === total ? 'balance' : 'other',
    received_on: input.today,
    recorded_by: input.userId,
  });
  if (ins.error) throw new Error(`payment insert: ${ins.error.message}`);

  let lock = '';
  if (after >= deposit) {
    const up = await db.from('bookings').update({ status: 'confirmed' }).eq('job_id', input.jobId).eq('status', 'tentative').select('id');
    if (up.error) throw new Error(`booking confirm: ${up.error.message}`);
    if ((up.data ?? []).length > 0) lock = '\n🔒 Deposit is in — the date and gear are now locked.';
  } else {
    const { data: held } = await db.from('bookings').select('id').eq('job_id', input.jobId).eq('status', 'confirmed').limit(1);
    lock = (held ?? []).length
      ? `\nThe date is already locked. ${formatRM(deposit - after)} more is needed to cover the new deposit.`
      : `\nThe date isn't locked yet — ${formatRM(deposit - after)} more is needed for the deposit.`;
  }
  await logEvent(db, { workspaceId: input.workspaceId, type: 'payment.recorded', source: input.source, actorId: input.userId, jobId: input.jobId, payload: { amount_sen: amount } });
  return `✅ Got it — ${formatRM(amount)} received for ${job.title}.\nPaid so far ${formatRM(after)} of ${formatRM(total)} · still to collect ${formatRM(total - after)}${lock}`;
}
