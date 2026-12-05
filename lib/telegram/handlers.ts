/**
 * lib/telegram/handlers.ts — intake handlers (TECH §7.1, B42).
 *
 * Fast work only (DB lookups, ack, rows); heavy work (ASR/LLM/PDF) is
 * registered with after() by the caller. Sends go ONLY to linked owner
 * chat ids (FR-14: Setia never messages a client).
 *
 * The handler functions are dependency-injected (db, sendMessage, runAfter)
 * so tests drive them with fakes — no Telegram, no live DB.
 */

import { detectAudioShape, normaliseMime, MAX_AUDIO_BYTES, ACK_TEXT, ACK_VOICE, TOO_LARGE_TEXT, linkInstructions, type AudioShape } from './format';

export type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data: string; message?: { chat: { id: number }; message_id: number } };
};

export type TgMessage = {
  message_id: number;
  chat: { id: number };
  from?: { id: number; username?: string };
  text?: string;
  reply_to_message?: { message_id: number; text?: string };
  voice?: { file_id: string; file_size?: number; mime_type?: string };
  audio?: { file_id: string; file_size?: number; mime_type?: string; file_name?: string };
  document?: { file_id: string; file_size?: number; mime_type?: string; file_name?: string };
  video_note?: { file_id: string; file_size?: number };
  forward_origin?: unknown;
  date?: number;
};

/** Everything the heavy (after()) step needs about one note. */
export type InboundTask = {
  chatId: number;
  workspaceId: string;
  userId: string;
  inboundId: string;
  runId: string;
  shape: AudioShape;
  text: string | null;
  forwarded: boolean;
  replyJobId: string | null;
  receivedAt: Date;
  /** the 'Diterima' message, edited as work progresses */
  ackMessageId?: number;
};

export type HandlerDeps = {
  /** supabase admin client-like facade (subset used here) */
  db: {
    from: (table: string) => {
      select: (cols: string) => { eq: (c: string, v: unknown) => { eq: (c: string, v: unknown) => { maybeSingle: () => Promise<{ data: unknown }> }; maybeSingle: () => Promise<{ data: unknown }> }; maybeSingle: () => Promise<{ data: unknown }> };
      insert: (row: Record<string, unknown>) => { select: (cols: string) => Promise<{ data: unknown }> };
      update: (row: Record<string, unknown>) => { eq: (c: string, v: unknown) => Promise<{ data: unknown }> };
    };
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  };
  sendMessage: (chatId: number, text: string, replyMarkup?: unknown) => Promise<{ message_id: number }>;
  /** after() — heavy work registered here (never awaited in the handler) */
  runAfter: (fn: () => Promise<void>) => void;
  botUsername: string;
  /** transcribe → price → reply; runs inside runAfter */
  process?: (task: InboundTask) => Promise<void>;
  /** owner questions: /gear, /out, /money, /supplier, /paid */
  command?: (input: { name: string; args: string; chatId: number; workspaceId: string; userId: string; replyJobId: string | null }) => Promise<string | null>;
  /** open jobs for /kerja */
  listJobs?: (workspaceId: string) => Promise<{ title: string; status: string }[]>;
};

/** Resolve the workspace for a Telegram chat via telegram_links. */
async function resolveLink(deps: HandlerDeps, chatId: number): Promise<{ workspace_id: string; user_id: string } | null> {
  const { data } = await deps.db
    .from('telegram_links')
    .select('workspace_id, user_id')
    .eq('chat_id', chatId)
    .eq('active', true)
    .maybeSingle();
  return (data as { workspace_id: string; user_id: string } | null) ?? null;
}

/** The job behind a Setia message the owner replied to, if any. */
async function repliedJobId(deps: HandlerDeps, chatId: number, replyTo: number | undefined): Promise<string | null> {
  if (replyTo === undefined) return null;
  const { data } = await deps.db
    .from('telegram_outbound')
    .select('job_id')
    .eq('chat_id', chatId)
    .eq('message_id', replyTo)
    .maybeSingle();
  return (data as { job_id: string } | null)?.job_id ?? null;
}

/** Record a bot message about a job so a reply routes as a change (§7.1). */
export async function recordOutbound(deps: HandlerDeps, chatId: number, messageId: number, workspaceId: string, jobId: string | null): Promise<void> {
  await deps.db.from('telegram_outbound').insert({
    chat_id: chatId,
    message_id: messageId,
    workspace_id: workspaceId,
    ...(jobId ? { job_id: jobId } : {}),
  });
}

/** Process one update. Returns a short outcome label for tests/logs. */
export async function handleUpdate(deps: HandlerDeps, update: TgUpdate): Promise<string> {
  const msg = update.message;
  if (!msg) return 'no_message';

  const chatId = msg.chat.id;
  const link = await resolveLink(deps, chatId);

  // /start <code> linking (works for unknown users)
  if (msg.text?.startsWith('/start')) {
    return handleStart(deps, msg, chatId);
  }

  // unknown user → link instructions, process nothing
  if (!link) {
    await deps.sendMessage(chatId, linkInstructions(deps.botUsername));
    return 'unknown_user';
  }

  // commands
  if (msg.text === '/baru') return handleModeCommand(deps, chatId, 'new');
  if (msg.text === '/kerja') return handleKerja(deps, chatId, link.workspace_id);
  if (msg.text === '/bantuan') {
    await deps.sendMessage(chatId, 'Forward a client voice note or message.\n\n/gear 19 dec — what is free that day\n/out — what is out now and due back\n/money — last week and next 6 weeks\n/supplier lighting — who to sub-rent from\n/paid — reply to a job when the client pays\n/kerja — open jobs\n/baru — treat next note as a new job');
    return 'help';
  }
  if (msg.text === '/ulang') {
    // next forwarded note is flagged real_revoiced
    const res = (await deps.db.from('telegram_links').update({ next_revoiced: true }).eq('chat_id', chatId)) as { error?: unknown };
    if (res.error) {
      await deps.sendMessage(chatId, 'Tak dapat set mod itu. / Could not set that mode.');
      return 'mode_failed';
    }
    await deps.sendMessage(chatId, 'Nota seterusnya akan ditanda sebagai re-voiced (real_revoiced). / Next note will be marked as re-voiced.');
    return 'ulang';
  }

  const slash = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(msg.text ?? '');
  if (slash && deps.command) {
    const answer = await deps.command({
      name: slash[1]!.toLowerCase(),
      args: (slash[2] ?? '').trim(),
      chatId,
      workspaceId: link.workspace_id,
      userId: link.user_id,
      replyJobId: await repliedJobId(deps, chatId, msg.reply_to_message?.message_id),
    });
    if (answer !== null) {
      await deps.sendMessage(chatId, answer);
      return `command_${slash[1]!.toLowerCase()}`;
    }
  }

  // text message (not a command) → same as voice with text input
  const shape = detectAudioShape(msg);
  const isText = !shape && msg.text && !msg.text.startsWith('/');

  if (!shape && !isText) {
    if (!msg.text) await deps.sendMessage(chatId, 'Hantar voice note, audio atau teks. / Send a voice note, audio or text.');
    return 'ignored';
  }

  // audio size guard (20 MB)
  if (shape && shape.file_size !== undefined && shape.file_size > MAX_AUDIO_BYTES) {
    await deps.sendMessage(chatId, TOO_LARGE_TEXT);
    return 'too_large';
  }

  // route kind: reply-to a Setia job message → change
  const replyJobId = await repliedJobId(deps, chatId, msg.reply_to_message?.message_id);
  const asChange = replyJobId !== null;

  // rate limit tg:{telegram_user_id} 20/60s (§11.4)
  const { data: rlOk } = await deps.db.rpc('rl_hit', { p_key: `tg:${msg.from?.id ?? chatId}`, p_window_seconds: 60, p_limit: 20 });
  if (rlOk === false) {
    await deps.sendMessage(chatId, 'Terlalu banyak nota — tunggu seminit. / Too many notes — wait a minute.');
    return 'rate_limited';
  }

  // inbound row + run row (fast); heavy work in after()
  const kind = asChange ? 'change' : 'auto';
  const inboundRow = shape
    ? {
        workspace_id: link.workspace_id,
        channel: 'telegram',
        kind: 'voice',
        audio_mime: normaliseMime(shape),
        telegram_message_id: msg.message_id,
      }
    : {
        workspace_id: link.workspace_id,
        channel: 'telegram',
        kind: 'text',
        telegram_message_id: msg.message_id,
      };
  const inboundId = await insertId(deps, 'inbound_messages', inboundRow);
  const runId = inboundId ? await insertId(deps, 'pipeline_runs', { workspace_id: link.workspace_id, inbound_message_id: inboundId, kind, status: 'queued' }) : null;
  if (!inboundId || !runId) {
    await deps.sendMessage(chatId, 'Tak dapat simpan nota — cuba lagi. / Could not save the note — try again.');
    return 'save_failed';
  }

  // ack within 3 s
  const ack = await deps.sendMessage(chatId, shape ? ACK_VOICE : ACK_TEXT);

  // heavy work (download, ASR, pipeline) — registered, never awaited here
  const task: InboundTask = {
    chatId,
    workspaceId: link.workspace_id,
    userId: link.user_id,
    inboundId,
    runId,
    shape,
    text: shape ? null : (msg.text ?? null),
    forwarded: msg.forward_origin !== undefined,
    replyJobId,
    receivedAt: msg.date ? new Date(msg.date * 1000) : new Date(),
    ackMessageId: ack.message_id,
  };
  deps.runAfter(async () => {
    await deps.process?.(task);
  });

  return asChange ? 'change_queued' : 'new_queued';
}

/** insert + return id (supabase returns an array without .single()). */
async function insertId(deps: HandlerDeps, table: string, row: Record<string, unknown>): Promise<string | null> {
  const { data } = await deps.db.from(table).insert(row).select('id');
  const first = (Array.isArray(data) ? data[0] : data) as { id?: string } | null | undefined;
  return first?.id ?? null;
}

async function handleStart(deps: HandlerDeps, msg: TgMessage, chatId: number): Promise<string> {
  const code = msg.text?.split(' ')[1] ?? '';
  if (!/^\d{6}$/.test(code)) {
    await deps.sendMessage(chatId, 'Format: /start 123456 — minta kod daripada owner. / Ask the owner for a 6-digit code.');
    return 'start_bad_code';
  }
  const { data } = await deps.db
    .from('telegram_link_codes')
    .select('workspace_id, user_id, expires_at, used_at')
    .eq('code', code)
    .maybeSingle();
  const row = data as { workspace_id: string; user_id: string; expires_at: string; used_at: string | null } | null;
  if (!row || row.used_at !== null || Date.parse(row.expires_at) < Date.now()) {
    await deps.sendMessage(chatId, 'Kod tidak sah atau telah luput. / Code invalid or expired.');
    return 'start_invalid';
  }
  const telegramUserId = msg.from?.id ?? chatId;
  const link = { chat_id: chatId, telegram_user_id: telegramUserId, workspace_id: row.workspace_id, user_id: row.user_id, active: true };
  const { data: existing } = await deps.db.from('telegram_links').select('chat_id').eq('telegram_user_id', telegramUserId).maybeSingle();
  const saved = (existing
    ? await deps.db.from('telegram_links').update(link).eq('telegram_user_id', telegramUserId)
    : await deps.db.from('telegram_links').insert(link).select('chat_id')) as { error?: unknown };
  if (saved.error) {
    await deps.sendMessage(chatId, 'Link gagal — cuba lagi. / Linking failed — try again.');
    return 'start_failed';
  }
  await deps.db.from('telegram_link_codes').update({ used_at: new Date().toISOString() }).eq('code', code);
  const { data: ws } = await deps.db.from('workspaces').select('name').eq('id', row.workspace_id).maybeSingle();
  await deps.sendMessage(chatId, `Linked to ${(ws as { name: string } | null)?.name ?? 'workspace'}. Forward a client voice note to start.`);
  return 'linked';
}

async function handleModeCommand(deps: HandlerDeps, chatId: number, mode: 'new'): Promise<string> {
  // next voice note forced new_job — stored on the link row (pipeline adapter reads it)
  const res = (await deps.db.from('telegram_links').update({ next_mode: mode }).eq('chat_id', chatId)) as { error?: unknown };
  if (res.error) {
    await deps.sendMessage(chatId, 'Tak dapat set mod itu. / Could not set that mode.');
    return 'mode_failed';
  }
  await deps.sendMessage(chatId, 'Nota seterusnya akan dibuat sebagai job baru. / Next note will start a new job.');
  return 'mode_new';
}

async function handleKerja(deps: HandlerDeps, chatId: number, workspaceId: string): Promise<string> {
  const jobs = (await deps.listJobs?.(workspaceId)) ?? [];
  const text = jobs.length > 0 ? jobs.map((j) => `• ${j.title} (${j.status})`).join('\n') : 'Tiada job terbuka. / No open jobs.';
  await deps.sendMessage(chatId, text);
  return 'kerja';
}
