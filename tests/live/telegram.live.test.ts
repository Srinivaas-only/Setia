/**
 * Live Telegram loop: real webhook dispatcher, real database, real AI — only
 * the Telegram network is faked. Runs on the DEMO AV workspace.
 * Skipped unless LIVE_USER_ID (an existing auth user id) is set:
 *
 *   LIVE_USER_ID=<uuid> LIVE_AUDIO=note.wav npx vitest run tests/live
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const pending: Promise<unknown>[] = [];
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => {
    pending.push(fn());
  },
}));

const live = process.env.LIVE_USER_ID;
const CHAT = 990000001;

type Sent = { kind: 'text' | 'doc'; text: string; buttons: string[]; id: number };

describe.skipIf(!live)('Telegram owner loop (live)', () => {
  it('forwarded note → draft → approve → PDF → reply change → diff', { timeout: 600_000 }, async () => {
    if (existsSync('.env.local')) process.loadEnvFile('.env.local');
    process.env.TELEGRAM_BOT_TOKEN = '1:fake';
    const { getAdminClient } = await import('@/lib/db/admin');
    const { dispatchUpdate } = await import('@/lib/telegram/runtime');
    const db = getAdminClient();

    const sent: Sent[] = [];
    let nextId = Math.floor(Date.now() / 1000) % 1_000_000_000;
    const record = (kind: Sent['kind'], text: string, opts?: { reply_markup?: { inline_keyboard: { callback_data?: string }[][] } }) => {
      const id = (nextId += 1);
      sent.push({ kind, text, id, buttons: (opts?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data ?? '').filter(Boolean) });
      console.log(`--- bot ${kind}:\n${text}`);
      return { message_id: id };
    };
    const api = {
      sendMessage: async (_c: number, text: string, opts?: never) => record('text', text, opts),
      sendDocument: async (_c: number, file: { filename?: string }, opts?: { caption?: string }) => record('doc', `${file.filename} ${opts?.caption ?? ''}`),
      answerCallbackQuery: async () => true,
      sendChatAction: async () => true,
      getFile: async () => ({ file_path: 'voice/note.wav' }),
    } as unknown as Parameters<typeof dispatchUpdate>[0];

    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      String(input).startsWith('https://api.telegram.org/file/')
        ? Promise.resolve(new Response(new Uint8Array(readFileSync(process.env.LIVE_AUDIO!))))
        : realFetch(input, init),
    );

    const { data: ws } = await db.from('workspaces').select('id').eq('slug', 'demo-av').single();
    const workspaceId = (ws as { id: string }).id;
    await db.from('telegram_links').delete().eq('telegram_user_id', CHAT);
    const link = await db.from('telegram_links').insert({ workspace_id: workspaceId, user_id: live, telegram_user_id: CHAT, chat_id: CHAT, active: true });
    expect(link.error).toBeNull();

    const drain = async () => {
      while (pending.length) await pending.shift();
    };
    let updateId = 1;
    const message = async (extra: Record<string, unknown>) => {
      const out = await dispatchUpdate(api, { update_id: (updateId += 1), message: { message_id: updateId, chat: { id: CHAT }, from: { id: CHAT }, ...extra } });
      await drain();
      return out;
    };
    const tap = async (data: string) => {
      await dispatchUpdate(api, { update_id: (updateId += 1), callback_query: { id: 'q', data, message: { chat: { id: CHAT }, message_id: 1 } } });
      await drain();
    };
    /** answer questions (preferring "skip" for unknown items) until a draft with Approve arrives */
    const untilDraft = async (): Promise<string> => {
      for (let i = 0; i < 6; i++) {
        const last = sent.at(-1)!;
        const approve = last.buttons.find((b) => b.startsWith('ap:'));
        if (approve) return approve;
        const answers = last.buttons.filter((b) => b.startsWith('qa:') && !b.endsWith(':free'));
        expect(answers.length, `no way forward from: ${last.text}`).toBeGreaterThan(0);
        await tap(/not in the rate card/i.test(last.text) ? answers.at(-1)! : answers[0]!);
      }
      throw new Error('never reached a draft');
    };

    try {
      const outcome = await message(
        process.env.LIVE_AUDIO
          ? { voice: { file_id: 'f', file_size: 1000, mime_type: 'audio/wav' }, forward_origin: {} }
          : { text: 'Dinner at MITEC on 20 January 2027, 800 pax. Need 4 wireless handheld mics and 2 sound engineers. How much?', forward_origin: {} },
      );
      expect(outcome).toBe('new_queued');
      const approve = await untilDraft();

      await tap(approve);
      const pdf = sent.find((s) => s.kind === 'doc');
      expect(pdf, 'PDF document sent').toBeTruthy();

      const changed = await message({ text: 'Add 2 more wireless handheld mics please.', reply_to_message: { message_id: pdf!.id } });
      expect(changed).toBe('change_queued');
      const approve2 = await untilDraft();
      expect(sent.at(-1)!.text).toContain('→');
      await tap(approve2);
      expect(sent.filter((s) => s.kind === 'doc')).toHaveLength(2);
    } finally {
      const { data: out } = await db.from('telegram_outbound').select('job_id').eq('chat_id', CHAT);
      for (const r of (out ?? []) as { job_id: string }[]) await db.from('bookings').update({ status: 'released' }).eq('job_id', r.job_id);
      await db.from('telegram_links').delete().eq('telegram_user_id', CHAT);
      vi.unstubAllGlobals();
    }
  });
});
