/**
 * lib/telegram/menu.ts — the tappable side of the bot: a plain-words keyboard,
 * a live "what needs me today" greeting, numbered job list, job cards with a
 * running log, payment and shortage buttons, and short plain-sentence
 * shortcuts ("what's out today", "sunway paid 3000"). Everything is read live
 * from the owner's own company data.
 */

import type { Api } from 'grammy';
import { getAdminClient } from '@/lib/db/admin';
import { logEvent } from '@/lib/db/events';
import { formatRM, parseRMInput } from '@/lib/engine/money';
import type { QuoteResult } from '@/lib/engine/types';
import type { ChangeOp } from '@/lib/domain/ops';
import {
  addDays, availabilityReport, cleanLabel, humanDay, moneyReport, outReport, parseDay, paymentPlan, planLines, recordPayment,
  supplierReport, todayIn, workspaceConfig,
} from '@/lib/pipeline/reports';
import { serviceDeps } from '@/lib/pipeline/deps';
import { applyManualOps, loadContext, undoChange, type Actor, type Outcome } from '@/lib/pipeline/service';
import { categorySummary, formatFullList, type InlineButton } from './format';
import type { JobSpec } from '@/lib/domain/jobspec';

export const MENU = {
  newEnquiry: '🎙 New client request',
  jobs: '📋 My jobs',
  gear: '📅 Is my gear free?',
  out: '🚚 Out and due back',
  money: '💵 Cashflow',
  suppliers: '📞 Who can lend gear?',
  help: '❓ How do I use this?',
} as const;

export const GEAR_PROMPT = '📅 Which date? Reply with it, e.g. 24 Dec';

export const menuKeyboard = {
  keyboard: [
    [{ text: MENU.newEnquiry }],
    [{ text: MENU.jobs }, { text: MENU.gear }],
    [{ text: MENU.out }, { text: MENU.money }],
    [{ text: MENU.suppliers }, { text: MENU.help }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Forward a voice note, or type here…',
};

export const HELP_TEXT = [
  'Here is how it works:',
  '',
  '1. Forward your client’s voice note here (or type what they asked).',
  '2. I price it from your rate card. If something is unclear, I ask — just tap an answer.',
  '3. Tap Approve to get the reply message and PDF. You send them to your client.',
  '4. Client changed something? Forward their new voice note as a reply to the quote, or tap “Change something”.',
  '5. Client paid? Tap “Money received”, or just type: sunway paid 3000',
  '',
  'You can also ask: “what’s out today”, “is kara free 19 dec”, “cashflow”.',
].join('\n');

const GREETING = /^(hi+|hello|hey|helo|hai|salam|assalamualaikum|morning|good (morning|afternoon|evening)|selamat \w+|yo|menu|\/menu|\/start)[\s!.]*$/i;
const HELP = /^(help|tolong|\/help|\/bantuan)[\s!.?]*$/i;

export type MenuContext = {
  api: Api;
  chatId: number;
  workspaceId: string;
  actor: Actor;
  /** send a message and remember which job it belongs to, so a reply updates that job */
  sendJob: (jobId: string, text: string, replyMarkup?: unknown) => Promise<void>;
  /** the person's first name, for greetings */
  name?: string;
  /** show a priced outcome (draft, diff, question) the same way a voice note's result is shown */
  deliver: (outcome: Outcome) => Promise<void>;
};

const say = async (c: MenuContext, text: string, replyMarkup: unknown = menuKeyboard): Promise<void> => {
  await c.api.sendMessage(c.chatId, text, { reply_markup: replyMarkup as never });
};
const inline = (rows: InlineButton[][]) => ({ inline_keyboard: rows });
const rowsOf = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

// ---------------------------------------------------------------- job data

type JobRow = {
  id: string; title: string; status: string; event_start: string | null; event_end: string | null; venue_label: string | null;
  approved_version_id: string | null; current_version_id: string | null;
};
type JobView = JobRow & { total: number; deposit: number; paid: number; version: number | null; snapshot: QuoteResult | null; badge: string; waiting: boolean };

/** Human status, never the database word. */
function badgeOf(j: JobRow, total: number, deposit: number, paid: number, openQuestion: boolean, locked: boolean): string {
  if (j.status === 'cancelled') return '⚪ Cancelled';
  if (openQuestion || j.status === 'needs_answer' || j.status === 'new') return '🟠 Needs your answer';
  if (j.current_version_id && j.current_version_id !== j.approved_version_id) return '🟡 Waiting for approval';
  if (j.status === 'sent') return '⏸ Postponed';
  if (total > 0 && paid >= total) return '✅ Fully paid';
  if (j.status === 'completed') return '🏁 Done — balance owed';
  if (paid >= deposit && deposit > 0) return '🟢 Confirmed (deposit in)';
  // a change raised the deposit after the date was already locked
  if (locked && paid > 0) return `🟢 Date locked · ${formatRM(deposit - paid)} more deposit due`;
  return '🔵 Quote sent — waiting deposit';
}

async function loadJobs(workspaceId: string, ids?: string[]): Promise<JobView[]> {
  const db = getAdminClient();
  let q = db.from('jobs').select('id, title, status, event_start, event_end, venue_label, approved_version_id, current_version_id').eq('workspace_id', workspaceId);
  if (ids) q = q.in('id', ids);
  else q = q.not('status', 'in', '(completed,cancelled)').gte('event_end', addDays(todayIn(), -1));
  const { data, error } = await q.order('event_start', { ascending: true, nullsFirst: true }).limit(60);
  if (error) throw new Error(`jobs: ${error.message}`);
  const jobs = (data ?? []) as JobRow[];
  if (jobs.length === 0) return [];
  const versionIds = jobs.map((j) => j.current_version_id ?? j.approved_version_id).filter((v): v is string => v !== null);
  const [{ data: vs }, { data: ps }, { data: qs }, { data: bs }] = await Promise.all([
    versionIds.length ? db.from('quote_versions').select('id, version, total_sen, deposit_required_sen, snapshot').in('id', versionIds) : Promise.resolve({ data: [] }),
    db.from('payments').select('job_id, amount_sen').in('job_id', jobs.map((j) => j.id)),
    db.from('questions').select('job_id').eq('status', 'open').in('job_id', jobs.map((j) => j.id)),
    db.from('bookings').select('job_id').eq('status', 'confirmed').in('job_id', jobs.map((j) => j.id)),
  ]);
  const held = new Set(((bs ?? []) as { job_id: string }[]).map((x) => x.job_id));
  const byId = new Map(((vs ?? []) as { id: string; version: number; total_sen: number; deposit_required_sen: number; snapshot: QuoteResult }[]).map((v) => [v.id, v]));
  const open = new Set(((qs ?? []) as { job_id: string }[]).map((x) => x.job_id));
  return jobs.map((j) => {
    const v = byId.get(j.current_version_id ?? j.approved_version_id ?? '');
    const paid = ((ps ?? []) as { job_id: string; amount_sen: number }[]).filter((p) => p.job_id === j.id).reduce((n, p) => n + Number(p.amount_sen), 0);
    const total = Number(v?.total_sen ?? 0);
    const deposit = Number(v?.deposit_required_sen ?? 0);
    return {
      ...j, total, deposit, paid, version: v?.version ?? null, snapshot: v?.snapshot ?? null,
      badge: badgeOf(j, total, deposit, paid, open.has(j.id), held.has(j.id)),
      waiting: Boolean(j.current_version_id && j.current_version_id !== j.approved_version_id),
    };
  });
}

// ---------------------------------------------------------------- greeting pulse

const partOfDay = (): string => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

export async function showPulse(c: MenuContext): Promise<void> {
  const db = getAdminClient();
  const today = todayIn();
  const jobs = await loadJobs(c.workspaceId);
  const waiting = jobs.filter((j) => j.badge.startsWith('🟡') || j.badge.startsWith('🟠'));
  const soon = jobs.filter((j) => j.approved_version_id && !j.waiting && j.status !== 'sent' && j.event_start && j.event_start >= today && j.event_start <= addDays(today, 2));
  const { data: back } = await db.from('bookings').select('label').eq('workspace_id', c.workspaceId).eq('status', 'confirmed').eq('end_date', addDays(today, -1));
  const returning = ((back ?? []) as { label: string }[]).map((b) => cleanLabel(b.label));
  const lines = [
    `${partOfDay()}${c.name ? `, ${c.name}` : ''}! Here’s what needs you today:`,
    '',
    waiting.length ? `🟡 ${waiting.length} quote${waiting.length > 1 ? 's are' : ' is'} waiting for your approval` : '🟡 No quotes waiting for you',
    soon.length ? `🗓 Coming up in the next 2 days: ${soon.slice(0, 3).map((j) => j.title).join('; ')}` : '🗓 No events in the next 2 days',
    returning.length ? `📦 Gear coming back today from: ${returning.slice(0, 3).join('; ')}` : '📦 No gear due back today',
    '',
    waiting.length ? 'Tap a quote below to review it — or forward me a new client request any time.' : 'Forward me a client’s voice note any time, or use the buttons below.',
  ];
  await say(c, lines.join('\n'), waiting.length ? inline(waiting.slice(0, 5).map((j) => [{ text: `${j.badge.slice(0, 2)} ${j.title}`.slice(0, 60), callback_data: `j:${j.id}` }])) : menuKeyboard);
}

export const showHelp = (c: MenuContext): Promise<void> => say(c, HELP_TEXT);

// ---------------------------------------------------------------- jobs

const PAGE = 5;

async function listJobs(c: MenuContext, offset = 0): Promise<void> {
  const jobs = await loadJobs(c.workspaceId);
  if (jobs.length === 0) return say(c, 'No upcoming jobs yet. Forward a client’s voice note to start one.');
  const page = jobs.slice(offset, offset + PAGE);
  const text = [
    `Your jobs (${offset + 1}–${offset + page.length} of ${jobs.length}):`,
    '',
    ...page.map((j, i) => `${offset + i + 1}. ${j.title}\n   ${j.event_start ? humanDay(j.event_start) : 'date TBC'} · ${j.total ? formatRM(j.total) : 'not priced yet'} · ${j.badge}`),
    '',
    'Tap a number to open it.',
  ].join('\n');
  const numbers: InlineButton[] = page.map((j, i) => ({ text: String(offset + i + 1), callback_data: `j:${j.id}` }));
  const nav: InlineButton[] = [];
  if (offset > 0) nav.push({ text: '⬅️ Back', callback_data: `m:jobs:${Math.max(0, offset - PAGE)}` });
  if (offset + PAGE < jobs.length) nav.push({ text: 'Next ➡️', callback_data: `m:jobs:${offset + PAGE}` });
  await say(c, text, inline(nav.length ? [numbers, nav] : [numbers]));
}

async function showJob(c: MenuContext, jobId: string): Promise<void> {
  const [job] = await loadJobs(c.workspaceId, [jobId]);
  if (!job) return say(c, 'I can’t find that job.');
  const db = getAdminClient();
  const { data: q } = await db.from('questions').select('id, prompt, options').eq('job_id', jobId).eq('status', 'open').maybeSingle();
  const question = q as { id: string; prompt: string; options: { id: string; label: string }[] } | null;

  const snap = job.snapshot;
  const config = await workspaceConfig(db, c.workspaceId);
  const labels = Object.fromEntries(((config as { categories?: { key: string; label: string }[] }).categories ?? []).map((x) => [x.key, x.label]));
  const lines = [
    `${job.title}`,
    `${job.badge}`,
    `${job.event_start ? humanDay(job.event_start) : 'Date TBC'}${job.event_end && job.event_end !== job.event_start ? ` – ${humanDay(job.event_end)}` : ''}${job.venue_label ? ` · ${job.venue_label}` : ''}`,
    ...(snap ? ['', snap.totals.discount_total_sen > 0 ? 'What it covers (after discount, before SST):' : 'What it covers (before SST):', ...categorySummary(snap, labels)] : []),
    ...(snap ? ['', `Total ${formatRM(job.total)} (v${job.version})`, `Deposit ${formatRM(job.deposit)} · Received ${formatRM(job.paid)} · Balance ${formatRM(job.total - job.paid)}`] : ['', 'Not priced yet.']),
    ...(question ? ['', `❓ Waiting for your answer: ${question.prompt}`] : []),
  ];
  const rows: InlineButton[][] = [];
  if (question) rows.push(...question.options.map((o) => [{ text: o.label.slice(0, 60), callback_data: `qa:${question.id}:${o.id}` }]));
  else if (job.waiting && snap?.can_approve) rows.push([{ text: '✅ Approve & get PDF', callback_data: `ap:${job.current_version_id}` }]);
  if (!question) rows.push([{ text: '✏️ Change something', callback_data: `ch:${jobId}` }]);
  if (job.approved_version_id) rows.push([{ text: '💵 Money received', callback_data: `pd:${jobId}` }, { text: '📄 Reply & PDF again', callback_data: `pdf:${job.approved_version_id}` }]);
  const listId = job.current_version_id ?? job.approved_version_id;
  if (listId) rows.push([{ text: '📄 Full price list', callback_data: `ls:${listId}` }]);
  rows.push([{ text: '📜 Job log', callback_data: `lg:${jobId}` }, ...(job.approved_version_id ? [] : [{ text: '🗑 Discard', callback_data: `dx:${jobId}` }])]);
  await c.sendJob(jobId, lines.join('\n'), inline(rows));
}

const LOG_TEXT: Record<string, (p: Record<string, unknown>) => string> = {
  'input.received': (p) => `Client request received (${p.channel === 'telegram' ? 'Telegram' : 'console'})`,
  'quote.version_created': (p) => `Quote v${p.version} priced at ${formatRM(Number(p.total_sen ?? 0))}`,
  'change.applied': (p) => `Client change applied → v${p.version}`,
  'change.undone': (p) => `Change undone → v${p.version}`,
  'approval.granted': (p) => `You approved v${p.version}`,
  'pdf.generated': () => 'PDF created',
  'payment.recorded': (p) => `Payment received: ${formatRM(Number(p.amount_sen ?? 0))}`,
  'capacity.clash_detected': () => 'Gear shortage flagged',
  'job.cancelled': () => 'Job discarded',
};

const stamp = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(iso));

async function showLog(c: MenuContext, jobId: string): Promise<void> {
  const db = getAdminClient();
  const [{ data: job }, { data: events }, { data: notes }, { data: qs }] = await Promise.all([
    db.from('jobs').select('title').eq('id', jobId).eq('workspace_id', c.workspaceId).maybeSingle(),
    db.from('events').select('type, payload, created_at').eq('job_id', jobId).order('created_at'),
    db.from('inbound_messages').select('transcript_redacted, received_at, kind').eq('job_id', jobId).order('received_at'),
    db.from('questions').select('prompt, answer, answered_at, created_at').eq('job_id', jobId).order('created_at'),
  ]);
  if (!job) return say(c, 'I can’t find that job.');
  const entries: { at: string; text: string }[] = [];
  for (const n of (notes ?? []) as { transcript_redacted: string | null; received_at: string; kind: string }[]) {
    if (n.transcript_redacted) entries.push({ at: n.received_at, text: `${n.kind === 'voice' ? '🎙 Voice note' : '💬 Message'}: “${n.transcript_redacted.slice(0, 140)}${n.transcript_redacted.length > 140 ? '…' : ''}”` });
  }
  for (const q of (qs ?? []) as { prompt: string; answer: { option_id?: string; free_text?: string } | null; answered_at: string | null; created_at: string }[]) {
    entries.push({ at: q.created_at, text: `❓ ${q.prompt}` });
    if (q.answered_at) entries.push({ at: q.answered_at, text: `↳ Answered${q.answer?.free_text ? `: “${q.answer.free_text}”` : ''}` });
  }
  for (const e of (events ?? []) as { type: string; payload: Record<string, unknown>; created_at: string }[]) {
    const f = LOG_TEXT[e.type];
    if (f) entries.push({ at: e.created_at, text: f(e.payload ?? {}) });
  }
  entries.sort((a, b) => a.at.localeCompare(b.at));
  const body = entries.length ? entries.slice(-25).map((e) => `[${stamp(e.at)}] ${e.text}`) : ['No history recorded for this job (it was entered before Setia).'];
  await say(c, [`📜 ${(job as { title: string }).title}`, '', ...body].join('\n').slice(0, 3900), inline([[{ text: '⬅️ Back to job', callback_data: `j:${jobId}` }]]));
}

async function showFullList(c: MenuContext, versionId: string): Promise<void> {
  const db = getAdminClient();
  const { data } = await db.from('quote_versions').select('job_id, version, spec, snapshot').eq('id', versionId).eq('workspace_id', c.workspaceId).maybeSingle();
  const v = data as { job_id: string; version: number; spec: JobSpec; snapshot: QuoteResult } | null;
  if (!v) return say(c, 'I can’t find that quote.');
  const config = await workspaceConfig(db, c.workspaceId);
  const labels = Object.fromEntries(((config as { categories?: { key: string; label: string }[] }).categories ?? []).map((x) => [x.key, x.label]));
  const t = v.snapshot.totals;
  const plan = planLines(paymentPlan(t.total_sen, t.deposit_required_sen, config.payment_schedule));
  await c.sendJob(v.job_id, formatFullList(v.spec, v.snapshot, v.version, plan, labels));
}

async function discard(c: MenuContext, jobId: string, sure: boolean): Promise<void> {
  const db = getAdminClient();
  const { data } = await db.from('jobs').select('title, status').eq('id', jobId).eq('workspace_id', c.workspaceId).maybeSingle();
  const job = data as { title: string; status: string } | null;
  if (!job) return say(c, 'I can’t find that job.');
  if (job.status === 'cancelled') return say(c, 'Already discarded.');
  if (!sure) {
    return say(c, `Discard “${job.title}”? It stays in your records as cancelled, and any gear hold is released.`, inline([[{ text: '🗑 Yes, discard', callback_data: `dy:${jobId}` }, { text: 'Keep it', callback_data: `j:${jobId}` }]]));
  }
  const up = await db.from('jobs').update({ status: 'cancelled' }).eq('id', jobId);
  if (up.error) throw new Error(`discard: ${up.error.message}`);
  await db.from('bookings').update({ status: 'released' }).eq('job_id', jobId);
  await db.from('questions').update({ status: 'dismissed' }).eq('job_id', jobId).eq('status', 'open');
  await logEvent(db, { workspaceId: c.workspaceId, type: 'job.cancelled', source: c.actor.isTeam ? 'team_test' : 'real_user', actorId: c.actor.userId, jobId });
  await say(c, `🗑 “${job.title}” discarded. It stays in your records as cancelled.`);
}

async function askChange(c: MenuContext, jobId: string): Promise<void> {
  const { data } = await getAdminClient().from('jobs').select('title').eq('id', jobId).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!data) return say(c, 'I can’t find that job.');
  await c.sendJob(jobId, `✏️ What changed for “${(data as { title: string }).title}”?\nForward the client’s voice note, type it, or hold the mic and say it.`, { force_reply: true, input_field_placeholder: 'e.g. add 2 more mics' });
}

// ---------------------------------------------------------------- money

/** The next instalment the client owes, and what to call it. */
async function nextInstalment(c: MenuContext, job: JobView): Promise<{ amount: number; name: string }> {
  const config = await workspaceConfig(getAdminClient(), c.workspaceId);
  const plan = paymentPlan(job.total, job.deposit, config.payment_schedule);
  const names = plan.map((_, i) => (i === 0 ? 'Deposit' : i === plan.length - 1 ? 'Final payment' : 'Second payment'));
  let running = 0;
  for (const [i, stage] of plan.entries()) {
    running += stage.amount_sen;
    if (running > job.paid) return { amount: running - job.paid, name: running - job.paid < stage.amount_sen ? `Rest of the ${names[i]!.toLowerCase()}` : names[i]! };
  }
  return { amount: job.total - job.paid, name: 'Balance' };
}

const nextDue = async (c: MenuContext, job: JobView): Promise<number> => (await nextInstalment(c, job)).amount;

async function askPayment(c: MenuContext, jobId: string): Promise<void> {
  const [job] = await loadJobs(c.workspaceId, [jobId]);
  if (!job?.approved_version_id) return say(c, 'Approve the quote first, then record payments.');
  if (job.waiting) return say(c, 'This job has a change you haven’t approved yet — approve it first so the balance is right.');
  const { amount: due, name } = await nextInstalment(c, job);
  if (due <= 0) return say(c, `All paid — ${formatRM(job.paid)} received.`);
  const rows: InlineButton[][] = [[{ text: `✅ ${name} received (${formatRM(due)})`, callback_data: `py:${jobId}:${job.paid}:${due}` }]];
  if (job.total - job.paid !== due) rows.push([{ text: `✅ Paid in full (${formatRM(job.total - job.paid)})`, callback_data: `py:${jobId}:${job.paid}:${job.total - job.paid}` }]);
  await c.sendJob(jobId, `How much did the client pay for “${job.title}”?\nOther amount? Just type it, e.g. ${job.title.split(/[ ,]/)[0]} paid 3000`, inline(rows));
}

/** amount travels in the button together with what was already paid, so a double tap can't record twice */
async function confirmPayment(c: MenuContext, jobId: string, paidBefore: number, amountSen: number): Promise<void> {
  const [job] = await loadJobs(c.workspaceId, [jobId]);
  if (!job) return say(c, 'I can’t find that job.');
  if (job.paid !== paidBefore) return say(c, `Already recorded — ${formatRM(job.paid)} received so far.`);
  const text = await recordPayment(getAdminClient(), {
    workspaceId: c.workspaceId, jobId, userId: c.actor.userId, amountText: (amountSen / 100).toFixed(2), today: todayIn(), source: c.actor.isTeam ? 'team_test' : 'real_user',
  });
  await c.sendJob(jobId, text);
}

/** "sunway paid 3000", "wtc settled full", "mitec bayar 5k" */
async function typedPayment(c: MenuContext, text: string): Promise<boolean> {
  const m = /^(.{3,40}?)\s+(?:has\s+|dah\s+|sudah\s+)?(paid|bayar|transferred|settled|settle)\b\s*(?:rm\s*)?([\d,.]+\s*k?|full|penuh|all)?\s*$/i.exec(text.trim());
  if (!m) return false;
  const words = m[1]!.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
  const jobs = (await loadJobs(c.workspaceId)).filter((j) => j.approved_version_id && !j.waiting);
  const hits = jobs.filter((j) => words.length > 0 && words.every((w) => `${j.title} ${j.venue_label ?? ''}`.toLowerCase().includes(w)));
  if (hits.length === 0) {
    await say(c, `I couldn’t find an approved job matching “${m[1]}”. Open it from 📋 My jobs and tap “Money received”.`);
    return true;
  }
  if (hits.length > 1) {
    await say(c, `Which job did “${m[1]}” pay for?`, inline(hits.slice(0, 5).map((j) => [{ text: j.title.slice(0, 60), callback_data: `pd:${j.id}` }])));
    return true;
  }
  const job = hits[0]!;
  const raw = (m[3] ?? '').trim().toLowerCase();
  const full = /^(full|penuh|all)$/.test(raw) || /settle/i.test(m[2]!);
  const amount = full ? job.total - job.paid : raw ? parseRMInput(raw.replace(/\s*k$/, '000')) : await nextDue(c, job);
  if (amount === null || amount <= 0) {
    await say(c, `How much did they pay? e.g. “${m[1]} paid 3000”`);
    return true;
  }
  await c.sendJob(job.id, `Record ${formatRM(amount)} for “${job.title}”?\nReceived so far ${formatRM(job.paid)} of ${formatRM(job.total)}.`, inline([[{ text: `✅ Yes, record ${formatRM(amount)}`, callback_data: `py:${job.id}:${job.paid}:${amount}` }]]));
  return true;
}

// ---------------------------------------------------------------- gear

function dateChoices() {
  const today = todayIn();
  const saturday = addDays(today, (6 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7);
  const days: [string, string][] = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    [`This ${humanDay(saturday)}`, saturday],
    [humanDay(addDays(saturday, 7)), addDays(saturday, 7)],
    [humanDay(addDays(saturday, 14)), addDays(saturday, 14)],
  ];
  const buttons = days.map(([label, day]) => ({ text: label, callback_data: `m:gear:${day}` }));
  return inline([buttons.slice(0, 2), buttons.slice(2), [{ text: '✏️ Type another date', callback_data: 'm:gear:type' }]]);
}

/** "is kara free 19 dec", "moving heads available on 24 dec?", "gear 19 dec" */
async function typedGear(c: MenuContext, text: string): Promise<boolean> {
  const t = text.toLowerCase().replace(/[?!.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\b(free|available|availability|kosong|ada tak|gear)\b/.test(t)) return false;
  const words = t.split(' ');
  const today = todayIn();
  for (let len = 3; len >= 1; len--) {
    for (let start = words.length - len; start >= 0; start--) {
      const day = parseDay(words.slice(start, start + len).join(' '), today);
      if (!day) continue;
      const filter = words
        .filter((w, i) => (i < start || i >= start + len) && !/^(is|are|my|the|any|got|on|for|free|available|availability|kosong|ada|tak|gear|check|we|do|have|still|bro|boss)$/.test(w))
        .map((w) => w.replace(/(e?s)$/, ''))
        .join(' ');
      await say(c, await availabilityReport(getAdminClient(), c.workspaceId, day, filter));
      return true;
    }
  }
  return false;
}

/** "📉 Quote only what's free": cut the line that uses the short stock down to what is free. */
async function trimToFree(c: MenuContext, jobId: string, stockCode: string): Promise<void> {
  const db = getAdminClient();
  const [job] = await loadJobs(c.workspaceId, [jobId]);
  if (!job?.current_version_id || !job.snapshot) return say(c, 'I can’t find that quote.');
  const short = job.snapshot.capacity?.rows.filter((r) => r.inventory_code === stockCode && r.shortfall > 0).sort((a, b) => b.shortfall - a.shortfall)[0];
  if (!short) return say(c, 'That gear is no longer short — nothing to change.');
  const { ctx } = await loadContext(db, c.workspaceId, c.actor, { excludeJobId: jobId });
  const { data: jr } = await db.from('jobs').select('spec').eq('id', jobId).single();
  const spec = (jr as { spec: { lines: { id: string; item_ref: string | null; quantity: number | null }[] } }).spec;
  const line = spec.lines.find((l) => l.item_ref && l.quantity && ctx.catalogue.items[l.item_ref]?.inventory.some((i) => i.inventory_code === stockCode && i.basis === 'quantity' && i.qty_per === 1));
  if (!line) return say(c, `${short.name} comes inside a package, so I can’t trim it — tap “Who can lend gear?” to sub-rent instead.`);
  const keep = (line.quantity ?? 0) - short.shortfall;
  const op: ChangeOp = keep > 0
    ? { op: 'update_line', target: { line_id: line.id }, set: { quantity: keep }, evidence: `only ${keep} free`, confidence: 1 }
    : { op: 'remove_line', target: { line_id: line.id }, evidence: 'none free', confidence: 1 };
  const outcome = await applyManualOps(serviceDeps(), { workspaceId: c.workspaceId, actor: c.actor, channel: 'telegram', jobId, ops: [op] });
  const said = keep > 0 ? `Quoted only the ${keep} free ${short.name}` : `Removed ${short.name} (none free)`;
  await c.deliver(outcome.kind === 'draft' ? { ...outcome, changeSummary: { en: `${said} — sub-rent the rest if the client insists`, ms: said } } : outcome);
}

async function showSuppliers(c: MenuContext): Promise<void> {
  const list = (await workspaceConfig(getAdminClient(), c.workspaceId)).suppliers ?? [];
  const categories = [...new Set(list.map((s) => s.category))];
  if (categories.length === 0) return say(c, 'No supplier list yet.');
  const icon: Record<string, string> = { audio: '🔊', lighting: '💡', video: '📺', structure: '🏗', effects: '✨', transport: '🚚' };
  const buttons = categories.map((x) => ({ text: `${icon[x] ?? '•'} ${x.charAt(0).toUpperCase()}${x.slice(1)}`, callback_data: `m:sup:${x}`.slice(0, 64) }));
  await say(c, 'What are you short of?', inline(rowsOf(buttons, 2)));
}

// ---------------------------------------------------------------- entry points

/** A tap on the keyboard, a greeting, a short question or a typed date. False = treat as a client request. */
export async function handleMenuMessage(c: MenuContext, text: string, repliedText: string | undefined, forwarded = false): Promise<boolean> {
  const db = getAdminClient();
  const t = text.trim();
  if (repliedText === GEAR_PROMPT) {
    const day = parseDay(t, todayIn());
    if (day) await say(c, await availabilityReport(db, c.workspaceId, day));
    else await say(c, GEAR_PROMPT, { force_reply: true });
    return true;
  }
  if (GREETING.test(t)) await showPulse(c);
  else if (HELP.test(t) || t === MENU.help) await showHelp(c);
  else if (t === MENU.newEnquiry || t === '/baru') {
    await db.from('telegram_links').update({ next_mode: 'new' }).eq('chat_id', c.chatId);
    await say(c, '🎙 Go ahead — forward the client’s voice note, record one, or type what they asked. I’ll start a new quote.');
  } else if (t === MENU.jobs || t === '/kerja') await listJobs(c);
  else if (t === MENU.gear) await say(c, 'Which day do you want to check?', dateChoices());
  else if (t === MENU.out || t === '/out') await say(c, await outReport(db, c.workspaceId, todayIn()));
  else if (t === MENU.money || t === '/money') await say(c, await moneyReport(db, c.workspaceId, todayIn()));
  else if (t === MENU.suppliers) await showSuppliers(c);
  // short typed questions from the owner (a forwarded client message always goes to quoting)
  else if (forwarded || t.length > 70 || t.startsWith('/')) return false;
  else if (/^(what'?s|whats|apa)\s+(out|keluar)|^out today|^gear out|due back/i.test(t)) await say(c, await outReport(db, c.workspaceId, todayIn()));
  else if (/^(cash ?flow|money|duit|sales|revenue|forecast)\b/i.test(t)) await say(c, await moneyReport(db, c.workspaceId, todayIn()));
  else if (/^(who can lend|sub-?rent|suppliers?)\b/i.test(t)) await showSuppliers(c);
  else if (/^(my )?jobs?$|^job list$/i.test(t)) await listJobs(c);
  else if (await typedPayment(c, t)) return true;
  else if (await typedGear(c, t)) return true;
  else return false;
  return true;
}

const MENU_CALLBACK = /^(m|j|ch|pd|py|lg|dx|dy|rq|rv|ls):|^qa:[^:]+:free$/;
export const isMenuCallback = (data: string): boolean => MENU_CALLBACK.test(data);

export async function handleMenuCallback(c: MenuContext, data: string): Promise<void> {
  const db = getAdminClient();
  const [kind, a = '', b = '', d = ''] = data.split(':');
  if (kind === 'm' && a === 'gear') {
    if (b === 'type') await say(c, GEAR_PROMPT, { force_reply: true, input_field_placeholder: '24 Dec' });
    else await say(c, await availabilityReport(db, c.workspaceId, b));
  } else if (kind === 'm' && a === 'sup') await say(c, await supplierReport(db, c.workspaceId, b));
  else if (kind === 'm' && a === 'supall') await showSuppliers(c);
  else if (kind === 'm' && a === 'jobs') await listJobs(c, Number(b) || 0);
  else if (kind === 'j') await showJob(c, a);
  else if (kind === 'lg') await showLog(c, a);
  else if (kind === 'ls') await showFullList(c, a);
  else if (kind === 'dx') await discard(c, a, false);
  else if (kind === 'dy') await discard(c, a, true);
  else if (kind === 'ch') await askChange(c, a);
  else if (kind === 'pd') await askPayment(c, a);
  else if (kind === 'py') await confirmPayment(c, a, Number(b), Number(d));
  else if (kind === 'rq') await trimToFree(c, a, b);
  else if (kind === 'rv') await c.deliver(await undoChange(serviceDeps(), { workspaceId: c.workspaceId, actor: c.actor, channel: 'telegram', versionId: a }));
  else if (kind === 'qa') {
    const { data: q } = await db.from('questions').select('job_id, prompt').eq('id', a).eq('workspace_id', c.workspaceId).maybeSingle();
    const question = q as { job_id: string; prompt: string } | null;
    if (!question) return say(c, 'That question is no longer open.');
    await c.sendJob(question.job_id, `✏️ ${question.prompt}\nType or say your answer.`, { force_reply: true });
  }
}
