/**
 * lib/telegram/runtime.ts — production wiring of the Telegram handlers:
 * real database, real sends, file downloads, and the shared pipeline.
 * Heavy work runs in Next's after() so the webhook answers fast.
 *
 * FR-14: every send goes to a linked owner chat; objects are always loaded
 * scoped to that chat's workspace.
 */

import { after } from 'next/server';
import { InputFile, type Api } from 'grammy';
import { serverEnv } from '@/lib/env';
import { getAdminClient } from '@/lib/db/admin';
import { approveVersion } from '@/lib/pipeline/approve';
import { serviceDeps } from '@/lib/pipeline/deps';
import { availabilityReport, moneyReport, outReport, parseDay, paymentPlan, planLines, recordPayment, supplierReport, todayIn, workspaceConfig } from '@/lib/pipeline/reports';
import { answerQuestion, applyChange, startFromTranscript, startNote, type Actor, type Outcome } from '@/lib/pipeline/service';
import { redact } from '@/lib/privacy/redact';
import { handleCallback, type CallbackDeps } from './callbacks';
import { joinOpenDemo, welcome } from './open-demo';
import { handleMenuCallback, handleMenuMessage, isMenuCallback, menuKeyboard, showHelp, showPulse, type MenuContext } from './menu';
import { formatDiffMessage, formatDraftMessage, formatQuestionMessage, linkInstructions, normaliseMime, type AudioShape } from './format';
import { handleUpdate, recordOutbound, type HandlerDeps, type InboundTask, type TgUpdate } from './handlers';

type Link = { workspaceId: string; actor: Actor };

const NO_RATE_CARD =
  'Rate card belum disediakan — import dulu di console (Rate card). / Your rate card is not set up yet — import it in the console under Rate card.';
const BROKE = 'Ada masalah semasa proses — cuba hantar semula. / Something went wrong while processing — please send it again.';

const botUsername = (): string => serverEnv().TELEGRAM_BOT_USERNAME || 'SetiaxBOT';

async function actorFor(workspaceId: string, userId: string): Promise<Actor> {
  const { data } = await getAdminClient().from('memberships').select('is_team').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  return { userId, isTeam: Boolean((data as { is_team: boolean } | null)?.is_team) };
}

async function linkFor(chatId: number): Promise<Link | null> {
  const { data } = await getAdminClient().from('telegram_links').select('workspace_id, user_id').eq('chat_id', chatId).eq('active', true).maybeSingle();
  const row = data as { workspace_id: string; user_id: string } | null;
  return row ? { workspaceId: row.workspace_id, actor: await actorFor(row.workspace_id, row.user_id) } : null;
}

function handlerDeps(api: Api): HandlerDeps {
  return {
    db: getAdminClient() as unknown as HandlerDeps['db'],
    sendMessage: (chatId, text, replyMarkup) =>
      api.sendMessage(chatId, text, replyMarkup ? { reply_markup: replyMarkup as never } : {}),
    runAfter: (fn) => runLater(api, null, fn),
    botUsername: botUsername(),
    process: (task) => processNote(api, task),
    command: async ({ name, args, workspaceId, userId, replyJobId }) => {
      const db = getAdminClient();
      const today = todayIn();
      if (name === 'gear' || name === 'barang') {
        // "/gear 19 dec kara" → date first, optional item filter after it
        const words = args.split(/\s+/).filter(Boolean);
        for (let n = Math.min(3, words.length); n >= 0; n--) {
          const day = n === 0 ? today : parseDay(words.slice(0, n).join(' '), today);
          if (day) return availabilityReport(db, workspaceId, day, words.slice(n).join(' '));
        }
        return 'Try: /gear 19 dec';
      }
      if (name === 'out' || name === 'keluar') return outReport(db, workspaceId, today);
      if (name === 'money' || name === 'duit') return moneyReport(db, workspaceId, today);
      if (name === 'supplier') return supplierReport(db, workspaceId, args);
      if (name === 'paid' || name === 'bayar') {
        if (!replyJobId) return 'Reply to a job message with /paid (or /paid 5000).';
        const actor = await actorFor(workspaceId, userId);
        return recordPayment(db, { workspaceId, jobId: replyJobId, userId, amountText: args, today, source: actor.isTeam ? 'team_test' : 'real_user' });
      }
      return null;
    },
    listJobs: async (workspaceId) => {
      const { data } = await getAdminClient()
        .from('jobs')
        .select('title, status')
        .eq('workspace_id', workspaceId)
        .not('status', 'in', '(completed,cancelled)')
        .order('updated_at', { ascending: false })
        .limit(10);
      return (data ?? []) as { title: string; status: string }[];
    },
  };
}

/** after() with a last-resort apology so the owner is never left waiting. */
function runLater(api: Api, chatId: number | null, fn: () => Promise<void>): void {
  after(async () => {
    try {
      await fn();
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'telegram_background_failed', detail: (err as Error).message }));
      if (chatId !== null) await api.sendMessage(chatId, BROKE).catch(() => {});
    }
  });
}

/** Send a job message and remember it, so a reply routes back to the job. */
async function sendJobMessage(api: Api, chatId: number, workspaceId: string, jobId: string, text: string, replyMarkup?: unknown): Promise<void> {
  const sent = await api.sendMessage(chatId, text, replyMarkup ? { reply_markup: replyMarkup as never } : {});
  await recordOutbound(handlerDeps(api), chatId, sent.message_id, workspaceId, jobId);
}

async function deliver(api: Api, chatId: number, workspaceId: string, outcome: Outcome): Promise<void> {
  const appUrl = serverEnv().NEXT_PUBLIC_APP_URL;
  switch (outcome.kind) {
    case 'draft': {
      const config = await workspaceConfig(getAdminClient(), workspaceId);
      const t = outcome.result.totals;
      const plan = planLines(paymentPlan(t.total_sen, t.deposit_required_sen, config.payment_schedule));
      const codes = outcome.result.lines.flatMap((l) => (l.item_code ? [l.item_code] : []));
      const { data: links } = codes.length
        ? await getAdminClient().from('rate_item_inventory').select('inventory_items!inner(code), rate_items!inner(code)').eq('workspace_id', workspaceId).eq('basis', 'quantity').eq('qty_per', 1).in('rate_items.code', codes)
        : { data: [] };
      const trimmable = ((links ?? []) as unknown as { inventory_items: { code: string } }[]).map((l) => l.inventory_items.code);
      const categoryLabels = Object.fromEntries(((config as { categories?: { key: string; label: string }[] }).categories ?? []).map((c) => [c.key, c.label]));
      const opts = { categoryLabels, trimmable, version: outcome.version, versionId: outcome.versionId, jobId: outcome.jobId, appUrl, notApplied: outcome.notApplied, plan, undo: Boolean(outcome.diff) && outcome.version > 1 };
      const card = outcome.diff
        ? formatDiffMessage(outcome.spec, outcome.result, outcome.diff, outcome.changeSummary?.en ?? outcome.diff.summary, opts)
        : formatDraftMessage(outcome.spec, outcome.result, outcome.spec.client_label ?? 'Client', opts);
      await sendJobMessage(api, chatId, workspaceId, outcome.jobId, card.text, card.replyMarkup);
      return;
    }
    case 'question': {
      const q = formatQuestionMessage(outcome.question);
      await sendJobMessage(api, chatId, workspaceId, outcome.jobId, `❓ Quick question about ${outcome.title}\n\n${q.text}\n\nTap an answer, or reply to this message.`, q.replyMarkup);
      return;
    }
    case 'ask_target': {
      const rows = outcome.candidates.map((c, i) => [{ text: c.title.slice(0, 60), callback_data: `jt:${outcome.runId}:${i}` }]);
      rows.push([{ text: '➕ No — it’s a new job', callback_data: `jt:${outcome.runId}:n` }]);
      await api.sendMessage(chatId, 'This sounds like a change to an existing job. Which one?', { reply_markup: { inline_keyboard: rows } });
      return;
    }
    case 'no_rate_card':
      await api.sendMessage(chatId, `${NO_RATE_CARD}\n${appUrl}/console/ratecard`);
      return;
    case 'failed':
      await api.sendMessage(chatId, outcome.message);
  }
}

async function download(api: Api, shape: NonNullable<AudioShape>): Promise<{ bytes: Uint8Array; mime: string }> {
  const file = await api.getFile(shape.file_id);
  if (!file.file_path) throw new Error('telegram returned no file_path');
  const res = await fetch(`https://api.telegram.org/file/bot${serverEnv().TELEGRAM_BOT_TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`telegram file download failed (${res.status})`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), mime: normaliseMime(shape) };
}

/** One-shot /baru and /ulang flags. */
async function takeModes(chatId: number): Promise<{ forceNew: boolean; revoiced: boolean }> {
  const db = getAdminClient();
  const { data } = await db.from('telegram_links').select('next_mode, next_revoiced').eq('chat_id', chatId).maybeSingle();
  const row = data as { next_mode: string | null; next_revoiced: boolean } | null;
  if (row && (row.next_mode || row.next_revoiced)) {
    await db.from('telegram_links').update({ next_mode: null, next_revoiced: false }).eq('chat_id', chatId);
  }
  return { forceNew: row?.next_mode === 'new', revoiced: Boolean(row?.next_revoiced) };
}

/** An open question this note is answering: a reply to it, or typed text soon after. */
async function questionBeingAnswered(task: InboundTask): Promise<string | null> {
  const db = getAdminClient();
  let query = db.from('questions').select('id').eq('workspace_id', task.workspaceId).eq('status', 'open');
  if (task.replyJobId) query = query.eq('job_id', task.replyJobId);
  else if (task.text && !task.forwarded && task.text.trim().length <= 80) query = query.gte('created_at', new Date(Date.now() - 2 * 3600 * 1000).toISOString());
  else return null;
  const { data } = await query.order('created_at', { ascending: false }).limit(1);
  return (data as { id: string }[] | null)?.[0]?.id ?? null;
}

export async function processNote(api: Api, task: InboundTask): Promise<void> {
  const db = getAdminClient();
  let status: 'done' | 'failed' = 'done';
  try {
    await db.from('pipeline_runs').update({ status: 'running', started_at: new Date().toISOString() }).eq('id', task.runId);
    await api.sendChatAction(task.chatId, 'typing').catch(() => {});
    const actor = await actorFor(task.workspaceId, task.userId);
    const modes = await takeModes(task.chatId);
    // the ack message becomes a live progress line, then disappears
    const progress = async (text: string): Promise<void> => {
      if (task.ackMessageId) await api.editMessageText(task.chatId, task.ackMessageId, text).catch(() => {});
    };
    const { data: wsRow } = await db.from('workspaces').select('name').eq('id', task.workspaceId).maybeSingle();
    const company = (wsRow as { name: string } | null)?.name ?? 'your';
    let priced = false;
    const deps = serviceDeps(async (e) => {
      if (!priced && (e.type === 'asr.done' || e.type === 'extract.chip')) {
        priced = true;
        await progress(`📋 Pricing against the ${company} rate card and checking gear…`);
      }
    });
    const note = task.shape ? { audio: await download(api, task.shape) } : { text: task.text ?? '' };
    const common = {
      workspaceId: task.workspaceId,
      actor,
      channel: 'telegram' as const,
      receivedAt: task.receivedAt,
      inboundId: task.inboundId,
      runId: task.runId,
      revoiced: modes.revoiced,
    };

    const questionId = modes.forceNew ? null : await questionBeingAnswered(task);
    let outcome: Outcome;
    if (questionId) {
      const answer = note.audio ? (await deps.asr.transcribe(note.audio.bytes, note.audio.mime)).text : (note.text ?? '');
      outcome = await answerQuestion(deps, { ...common, questionId, freeText: redact(answer) });
    } else if (task.replyJobId && !modes.forceNew) {
      outcome = await applyChange(deps, { ...common, ...note, jobId: task.replyJobId });
    } else {
      outcome = await startNote(deps, { ...common, ...note, mode: modes.forceNew ? 'new' : 'auto' });
    }
    if (outcome.kind === 'failed') status = 'failed';
    await deliver(api, task.chatId, task.workspaceId, outcome);
    if (task.ackMessageId) await api.deleteMessage(task.chatId, task.ackMessageId).catch(() => {});
  } catch (err) {
    status = 'failed';
    console.error(JSON.stringify({ level: 'error', msg: 'telegram_note_failed', run_id: task.runId, detail: (err as Error).message }));
    await api.sendMessage(task.chatId, BROKE);
  } finally {
    await db.from('pipeline_runs').update({ status, finished_at: new Date().toISOString() }).eq('id', task.runId);
  }
}

function callbackDeps(api: Api, chatId: number): CallbackDeps {
  const unlinked = async (): Promise<void> => {
    await api.sendMessage(chatId, linkInstructions(botUsername()));
  };
  return {
    answerCallbackQuery: async (id) => {
      await api.answerCallbackQuery(id).catch(() => {});
    },
    sendMessage: (to, text, replyMarkup) => api.sendMessage(to, text, replyMarkup ? { reply_markup: replyMarkup as never } : {}),
    sendDocument: (to, name, bytes) => api.sendDocument(to, new InputFile(bytes, name)),
    runAfter: (fn) => runLater(api, chatId, fn),
    performApproval: async (versionId) => {
      const link = await linkFor(chatId);
      if (!link) {
        await unlinked();
        return 'handled';
      }
      const deps = serviceDeps();
      const result = await approveVersion(
        { db: deps.db, llm: deps.llm },
        { versionId, workspaceId: link.workspaceId, actor: link.actor, channel: 'telegram' },
      );
      if (!result.ok) {
        await api.sendMessage(chatId, `${result.message_ms}\n${result.message}`);
        return 'handled';
      }
      // 1: copy-ready reply  2: PDF  3: client link
      await sendJobMessage(api, chatId, link.workspaceId, result.jobId, result.replyDraft || `Approved v${result.version}.`);
      if (result.pdfBytes) {
        const doc = await api.sendDocument(chatId, new InputFile(result.pdfBytes, `Quote-v${result.version}.pdf`), {
          caption: `v${result.version} approved. Forward the message above and this PDF to your client.${result.dateOnHold ? ' The date is on hold until the deposit comes in.' : ''}`,
          reply_markup: {
            inline_keyboard: [[{ text: '✏️ Change something', callback_data: `ch:${result.jobId}` }, { text: '💵 Money received', callback_data: `pd:${result.jobId}` }]],
          },
        });
        await recordOutbound(handlerDeps(api), chatId, doc.message_id, link.workspaceId, result.jobId);
      } else {
        await api.sendMessage(chatId, 'PDF belum siap — buka di console. / The PDF failed to render — open it in the console.');
      }
      return 'handled';
    },
    answerQuestion: async (questionId, optionId) => {
      runLater(api, chatId, async () => {
        const link = await linkFor(chatId);
        if (!link) return unlinked();
        const outcome = await answerQuestion(serviceDeps(), {
          workspaceId: link.workspaceId,
          actor: link.actor,
          channel: 'telegram',
          questionId,
          optionId,
        });
        await deliver(api, chatId, link.workspaceId, outcome);
      });
      return { ok: true, handled: true };
    },
    chooseTarget: async (runId, choice) => {
      runLater(api, chatId, async () => {
        const link = await linkFor(chatId);
        if (!link) return unlinked();
        const db = getAdminClient();
        const { data } = await db.from('pipeline_runs').select('result, inbound_message_id').eq('id', runId).eq('workspace_id', link.workspaceId).maybeSingle();
        const run = data as { result: { candidates?: string[] } | null; inbound_message_id: string | null } | null;
        const candidates = run?.result?.candidates;
        if (!run || !candidates) {
          await api.sendMessage(chatId, 'Sudah diproses. / Already handled.');
          return;
        }
        await db.from('pipeline_runs').update({ result: { chosen: choice } }).eq('id', runId);
        const { data: ib } = await db.from('inbound_messages').select('transcript_redacted').eq('id', run.inbound_message_id ?? '').maybeSingle();
        const transcript = (ib as { transcript_redacted: string | null } | null)?.transcript_redacted;
        if (!transcript) {
          await api.sendMessage(chatId, BROKE);
          return;
        }
        const common = { workspaceId: link.workspaceId, actor: link.actor, channel: 'telegram' as const, inboundId: run.inbound_message_id, runId };
        const jobId = candidates[Number(choice)];
        const outcome =
          choice !== 'n' && jobId
            ? await applyChange(serviceDeps(), { ...common, jobId, transcript })
            : await startFromTranscript(serviceDeps(), common, transcript);
        await deliver(api, chatId, link.workspaceId, outcome);
      });
    },
    draftSubrental: async () => null,
  };
}

function menuContext(api: Api, chatId: number, link: Link, name?: string): MenuContext {
  return {
    ...(name ? { name } : {}),
    api,
    chatId,
    workspaceId: link.workspaceId,
    actor: link.actor,
    sendJob: (jobId, text, replyMarkup) => sendJobMessage(api, chatId, link.workspaceId, jobId, text, replyMarkup),
    deliver: (outcome) => deliver(api, chatId, link.workspaceId, outcome),
  };
}

/** Entry point for the webhook. */
export async function dispatchUpdate(api: Api, update: unknown): Promise<string> {
  const u = update as TgUpdate;
  // open demo: a stranger is joined to the demo company on their first message or tap
  const first = u.message ?? null;
  const chat = first?.chat.id ?? u.callback_query?.message?.chat.id;
  const sender = first?.from?.id ?? (u.callback_query as { from?: { id: number } } | undefined)?.from?.id ?? chat;
  if (chat !== undefined && sender !== undefined && !(first?.text && /^\/start\s+\d/.test(first.text)) && !(await linkFor(chat))) {
    const name = (first?.from as { first_name?: string } | undefined)?.first_name ?? 'there';
    const company = await joinOpenDemo(chat, sender, name);
    if (company) {
      const link = await linkFor(chat);
      if (link) {
        const c = menuContext(api, chat, link, name);
        await api.sendMessage(chat, welcome(name, company), { reply_markup: menuKeyboard as never });
        // a greeting or /start just gets the tour; anything else is processed as normal
        if (!first?.text || /^(\/start|hi+|hello|hey|hai|salam|menu)(\s|[!.?]|$)/i.test(first.text.trim()) || u.callback_query) {
          await showPulse(c);
          if (u.callback_query) await api.answerCallbackQuery(u.callback_query.id).catch(() => {});
          return 'joined_demo';
        }
      }
    }
  }
  if (u.callback_query) {
    const chatId = u.callback_query.message?.chat.id;
    if (chatId === undefined) return 'no_chat';
    const { id, data } = u.callback_query;
    if (isMenuCallback(data)) {
      await api.answerCallbackQuery(id).catch(() => {});
      const link = await linkFor(chatId);
      if (!link) {
        await api.sendMessage(chatId, linkInstructions(botUsername()));
        return 'unknown_user';
      }
      runLater(api, chatId, () => handleMenuCallback(menuContext(api, chatId, link), data));
      return 'menu_tap';
    }
    return handleCallback(callbackDeps(api, chatId), u.callback_query);
  }
  const msg = u.message;
  if (msg?.text) {
    const link = await linkFor(msg.chat.id);
    // "/start 123456" is linking, handled below; everything else may be a menu tap
    if (link && !/^\/start\s+\d/.test(msg.text) && (await handleMenuMessage(menuContext(api, msg.chat.id, link, (msg.from as { first_name?: string } | undefined)?.first_name), msg.text, msg.reply_to_message?.text, msg.forward_origin !== undefined))) {
      return 'menu';
    }
  }
  const outcome = await handleUpdate(handlerDeps(api), u);
  if (outcome === 'linked' && msg) {
    const link = await linkFor(msg.chat.id);
    if (link) {
      await showHelp(menuContext(api, msg.chat.id, link));
      await showPulse(menuContext(api, msg.chat.id, link));
    }
  }
  return outcome;
}
