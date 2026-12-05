/**
 * lib/telegram/menu.ts — the tappable side of the bot: a plain-words keyboard
 * under the chat, follow-up choice buttons, and "type your own" prompts, so
 * the owner never has to remember a command.
 */

import type { Api } from 'grammy';
import { getAdminClient } from '@/lib/db/admin';
import { formatRM } from '@/lib/engine/money';
import {
  addDays, availabilityReport, humanDay, moneyReport, outReport, parseDay, paymentPlan, recordPayment,
  supplierReport, todayIn, workspaceConfig,
} from '@/lib/pipeline/reports';
import type { Actor } from '@/lib/pipeline/service';
import type { InlineButton } from './format';

export const MENU = {
  newEnquiry: '🎙 New client request',
  gear: '📅 Is my gear free?',
  out: '🚚 Gear out today',
  money: '💰 Sales and forecast',
  jobs: '📋 My jobs',
  suppliers: '📞 Who can lend gear?',
  help: '❓ How do I use this?',
} as const;

export const GEAR_PROMPT = '📅 Which date? Reply with it, e.g. 24 Dec';

export const menuKeyboard = {
  keyboard: [
    [{ text: MENU.newEnquiry }],
    [{ text: MENU.gear }, { text: MENU.out }],
    [{ text: MENU.jobs }, { text: MENU.money }],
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
  '2. I price it. If something is unclear, I ask — just tap an answer.',
  '3. Tap Approve to get the reply message and PDF. You send them to your client.',
  '4. Client changed something? Tap “Change something” under the quote.',
  '5. Client paid? Tap “Money received”.',
  '',
  'The buttons below answer the everyday questions. You can always type or talk instead.',
].join('\n');

const GREETING = /^(hi|hii+|hello|hey|helo|hai|salam|yo|menu|help|\/menu|\/help|\/bantuan|\/start)[\s!.]*$/i;

export type MenuContext = {
  api: Api;
  chatId: number;
  workspaceId: string;
  actor: Actor;
  /** send a message and remember which job it belongs to, so a reply updates that job */
  sendJob: (jobId: string, text: string, replyMarkup?: unknown) => Promise<void>;
};

const say = async (c: MenuContext, text: string, replyMarkup: unknown = menuKeyboard): Promise<void> => {
  await c.api.sendMessage(c.chatId, text, { reply_markup: replyMarkup as never });
};

const inline = (rows: InlineButton[][]) => ({ inline_keyboard: rows });

export const showHelp = (c: MenuContext): Promise<void> => say(c, HELP_TEXT);

function dateChoices() {
  const today = todayIn();
  const saturday = addDays(today, (6 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7);
  const days: [string, string][] = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    [humanDay(saturday), saturday],
    [humanDay(addDays(saturday, 7)), addDays(saturday, 7)],
    [humanDay(addDays(saturday, 14)), addDays(saturday, 14)],
  ];
  const buttons = days.map(([label, day]) => ({ text: label, callback_data: `m:gear:${day}` }));
  return inline([buttons.slice(0, 2), buttons.slice(2), [{ text: '✏️ Type another date', callback_data: 'm:gear:type' }]]);
}

async function listJobs(c: MenuContext): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('jobs')
    .select('id, title, event_start, status')
    .eq('workspace_id', c.workspaceId)
    .not('status', 'in', '(completed,cancelled)')
    .gte('event_start', addDays(todayIn(), -3))
    .order('event_start')
    .limit(8);
  if (error) throw new Error(`jobs list: ${error.message}`);
  const jobs = (data ?? []) as { id: string; title: string; event_start: string; status: string }[];
  if (jobs.length === 0) return say(c, 'No upcoming jobs yet. Forward a client’s voice note to start one.');
  await say(c, 'Your next jobs — tap one:', inline(jobs.map((j) => [{ text: `${humanDay(j.event_start)} · ${j.title}`.slice(0, 60), callback_data: `j:${j.id}` }])));
}

type JobInfo = { title: string; approved_version_id: string | null; current_version_id: string | null };

async function jobMoney(c: MenuContext, jobId: string) {
  const db = getAdminClient();
  const { data: job } = await db.from('jobs').select('title, approved_version_id, current_version_id').eq('id', jobId).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!job) return null;
  const j = job as JobInfo;
  const versionId = j.current_version_id ?? j.approved_version_id;
  const { data: v } = versionId ? await db.from('quote_versions').select('version, total_sen, deposit_required_sen').eq('id', versionId).maybeSingle() : { data: null };
  const { data: p } = await db.from('payments').select('amount_sen').eq('job_id', jobId);
  const paid = ((p ?? []) as { amount_sen: number }[]).reduce((n, x) => n + Number(x.amount_sen), 0);
  return { job: j, versionId, paid, version: v as { version: number; total_sen: number; deposit_required_sen: number } | null };
}

async function showJob(c: MenuContext, jobId: string): Promise<void> {
  const info = await jobMoney(c, jobId);
  if (!info) return say(c, 'I can’t find that job.');
  if (!info.version) return say(c, 'That job has no quote yet — answer its question first.');
  const { job, version, versionId, paid } = info;
  const waiting = job.approved_version_id !== versionId;
  const rows: InlineButton[][] = [];
  if (waiting) rows.push([{ text: `✅ Approve v${version.version}`, callback_data: `ap:${versionId}` }]);
  rows.push([{ text: '✏️ Change something', callback_data: `ch:${jobId}` }]);
  if (job.approved_version_id) rows.push([{ text: '💵 Money received', callback_data: `pd:${jobId}` }]);
  await c.sendJob(
    jobId,
    `${job.title}\nTotal ${formatRM(Number(version.total_sen))} (v${version.version}${waiting ? ', not approved yet' : ''})\nReceived ${formatRM(paid)} · balance ${formatRM(Number(version.total_sen) - paid)}`,
    inline(rows),
  );
}

async function askChange(c: MenuContext, jobId: string): Promise<void> {
  const info = await jobMoney(c, jobId);
  if (!info) return say(c, 'I can’t find that job.');
  await c.sendJob(jobId, `✏️ What changed for “${info.job.title}”?\nType it here, or hold the mic and say it.`, { force_reply: true, input_field_placeholder: 'e.g. add 2 more mics' });
}

async function askPayment(c: MenuContext, jobId: string): Promise<void> {
  const info = await jobMoney(c, jobId);
  if (!info?.job.approved_version_id || !info.version) return say(c, 'Approve the quote first, then record payments.');
  const total = Number(info.version.total_sen);
  const config = await workspaceConfig(getAdminClient(), c.workspaceId);
  let running = 0;
  let due = total - info.paid;
  for (const stage of paymentPlan(total, Number(info.version.deposit_required_sen), config.payment_schedule)) {
    running += stage.amount_sen;
    if (running > info.paid) {
      due = running - info.paid;
      break;
    }
  }
  if (due <= 0) return say(c, `All paid — ${formatRM(info.paid)} received.`);
  // the amount already received travels in the button, so a double tap can't record twice
  await c.sendJob(
    jobId,
    `Did the client pay ${formatRM(due)} for “${info.job.title}”?\nDifferent amount? Reply to this message with: /paid 5000`,
    inline([[{ text: `✅ Yes, ${formatRM(due)} received`, callback_data: `py:${jobId}:${info.paid}` }]]),
  );
}

async function confirmPayment(c: MenuContext, jobId: string, paidBefore: number): Promise<void> {
  const info = await jobMoney(c, jobId);
  if (!info) return say(c, 'I can’t find that job.');
  if (info.paid !== paidBefore) return say(c, `Already recorded — ${formatRM(info.paid)} received so far.`);
  const text = await recordPayment(getAdminClient(), {
    workspaceId: c.workspaceId, jobId, userId: c.actor.userId, amountText: '', today: todayIn(), source: c.actor.isTeam ? 'team_test' : 'real_user',
  });
  await c.sendJob(jobId, text);
}

async function showSuppliers(c: MenuContext): Promise<void> {
  const list = (await workspaceConfig(getAdminClient(), c.workspaceId)).suppliers ?? [];
  const categories = [...new Set(list.map((s) => s.category))];
  if (categories.length === 0) return say(c, 'No supplier list yet.');
  const buttons = categories.map((x) => ({ text: x.charAt(0).toUpperCase() + x.slice(1), callback_data: `m:sup:${x}`.slice(0, 64) }));
  const rows: InlineButton[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  await say(c, 'What are you short of?', inline(rows));
}

/** A tap on the keyboard, a greeting, or a typed date. False = not a menu message. */
export async function handleMenuMessage(c: MenuContext, text: string, repliedText: string | undefined): Promise<boolean> {
  const db = getAdminClient();
  const t = text.trim();
  if (repliedText === GEAR_PROMPT) {
    const day = parseDay(t, todayIn());
    if (day) await say(c, await availabilityReport(db, c.workspaceId, day));
    else await say(c, GEAR_PROMPT, { force_reply: true });
    return true;
  }
  if (GREETING.test(t) || t === MENU.help) await showHelp(c);
  else if (t === MENU.newEnquiry) {
    await db.from('telegram_links').update({ next_mode: 'new' }).eq('chat_id', c.chatId);
    await say(c, '🎙 Go ahead — forward the client’s voice note, record one, or type what they asked.');
  } else if (t === MENU.gear) await say(c, 'Which day do you want to check?', dateChoices());
  else if (t === MENU.out) await say(c, await outReport(db, c.workspaceId, todayIn()));
  else if (t === MENU.money) await say(c, await moneyReport(db, c.workspaceId, todayIn()));
  else if (t === MENU.jobs || t === '/kerja') await listJobs(c);
  else if (t === MENU.suppliers) await showSuppliers(c);
  else return false;
  return true;
}

const MENU_CALLBACK = /^(m|j|ch|pd|py):|^qa:[^:]+:free$/;
export const isMenuCallback = (data: string): boolean => MENU_CALLBACK.test(data);

export async function handleMenuCallback(c: MenuContext, data: string): Promise<void> {
  const db = getAdminClient();
  const [kind, a = '', b = ''] = data.split(':');
  if (kind === 'm' && a === 'gear') {
    if (b === 'type') await say(c, GEAR_PROMPT, { force_reply: true, input_field_placeholder: '24 Dec' });
    else await say(c, await availabilityReport(db, c.workspaceId, b));
  } else if (kind === 'm' && a === 'sup') await say(c, await supplierReport(db, c.workspaceId, b));
  else if (kind === 'j') await showJob(c, a);
  else if (kind === 'ch') await askChange(c, a);
  else if (kind === 'pd') await askPayment(c, a);
  else if (kind === 'py') await confirmPayment(c, a, Number(b));
  else if (kind === 'qa') {
    const { data: q } = await db.from('questions').select('job_id, prompt').eq('id', a).eq('workspace_id', c.workspaceId).maybeSingle();
    const question = q as { job_id: string; prompt: string } | null;
    if (!question) return say(c, 'That question is no longer open.');
    await c.sendJob(question.job_id, `✏️ ${question.prompt}\nType or say your answer.`, { force_reply: true });
  }
}
