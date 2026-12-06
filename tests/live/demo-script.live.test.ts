/**
 * Live run of docs/demo-script.md through the real webhook dispatcher,
 * database and AI on the synthetic workspace; only Telegram's network is
 * faked. Jobs it creates are deleted afterwards.
 *
 *   LIVE_DEMO=1 LIVE_A=noteA.wav LIVE_B=noteB.wav npx vitest run tests/live/demo-script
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

const CHAT = 990000003;
type Sent = { kind: 'text' | 'doc'; text: string; buttons: { data: string; label: string }[]; id: number };

describe.skipIf(!process.env.LIVE_DEMO)('demo script (live)', () => {
  it('runs every scene', { timeout: 900_000 }, async () => {
    if (existsSync('.env.local')) process.loadEnvFile('.env.local');
    process.env.TELEGRAM_BOT_TOKEN = '1:fake';
    const { getAdminClient } = await import('@/lib/db/admin');
    const { dispatchUpdate } = await import('@/lib/telegram/runtime');
    const db = getAdminClient();

    const sent: Sent[] = [];
    let nextId = Math.floor(Date.now() / 1000) % 1_000_000_000;
    const record = (kind: Sent['kind'], text: string, opts?: { reply_markup?: { inline_keyboard: { callback_data?: string; text: string }[][] } }) => {
      const id = (nextId += 1);
      const buttons = (opts?.reply_markup?.inline_keyboard ?? []).flat().flatMap((b) => (b.callback_data ? [{ data: b.callback_data, label: b.text }] : []));
      sent.push({ kind, text, id, buttons });
      console.log(`--- bot ${kind}:\n${text}${buttons.length ? `\n[${buttons.map((b) => b.label).join('] [')}]` : ''}`);
      return { message_id: id };
    };
    let audioFile = '';
    const api = {
      sendMessage: async (_c: number, text: string, opts?: never) => record('text', text, opts),
      sendDocument: async (_c: number, file: { filename?: string }, opts?: { caption?: string }) => record('doc', `${file.filename} ${opts?.caption ?? ''}`, opts as never),
      answerCallbackQuery: async () => true,
      sendChatAction: async () => true,
      editMessageText: async () => true,
      deleteMessage: async () => true,
      getFile: async () => ({ file_path: 'voice/note.wav' }),
    } as unknown as Parameters<typeof dispatchUpdate>[0];
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      String(input).startsWith('https://api.telegram.org/file/') ? Promise.resolve(new Response(new Uint8Array(readFileSync(audioFile)))) : realFetch(input, init),
    );

    const { data: ws } = await db.from('workspaces').select('id').eq('slug', 'tsl-demo').single();
    const workspaceId = (ws as { id: string }).id;
    const { data: member } = await db.from('memberships').select('user_id').eq('workspace_id', workspaceId).limit(1).single();
    const userId = (member as { user_id: string }).user_id;
    const started = new Date().toISOString();
    await db.from('telegram_links').delete().eq('telegram_user_id', CHAT);
    expect((await db.from('telegram_links').insert({ workspace_id: workspaceId, user_id: userId, telegram_user_id: CHAT, chat_id: CHAT, active: true })).error).toBeNull();

    let update = 0;
    const drain = async () => {
      while (pending.length) await pending.shift();
    };
    const say = async (extra: Record<string, unknown>) => {
      await dispatchUpdate(api, { update_id: (update += 1), message: { message_id: 5000 + update, chat: { id: CHAT }, from: { id: CHAT }, ...extra } });
      await drain();
      return sent.at(-1)!;
    };
    const voice = (file: string, extra: Record<string, unknown> = {}) => {
      audioFile = file;
      return say({ voice: { file_id: 'f', file_size: 1000, mime_type: 'audio/wav' }, forward_origin: {}, ...extra });
    };
    const tap = async (data: string) => {
      await dispatchUpdate(api, { update_id: (update += 1), callback_query: { id: 'q', data, message: { chat: { id: CHAT }, message_id: 1 } } });
      await drain();
      return sent.at(-1)!;
    };
    const untilDraft = async (): Promise<{ draft: Sent; approve: string; asked: number }> => {
      for (let asked = 0; asked < 5; asked++) {
        const last = sent.at(-1)!;
        const approve = last.buttons.find((b) => b.data.startsWith('ap:'));
        if (approve) return { draft: last, approve: approve.data, asked };
        const choices = last.buttons.filter((b) => b.data.startsWith('qa:') && !b.data.endsWith(':free'));
        expect(choices.length, `stuck on: ${last.text}`).toBeGreaterThan(0);
        await tap((/rate card/i.test(last.text) ? choices.at(-1)! : choices[0]!).data);
      }
      throw new Error('never reached an approvable draft');
    };

    try {
      // a brand-new Telegram user is joined to the demo on their first "hi" — no code
      const STRANGER = CHAT + 7;
      await db.from('telegram_links').delete().eq('telegram_user_id', STRANGER);
      await dispatchUpdate(api, { update_id: (update += 1), message: { message_id: 9000, chat: { id: STRANGER }, from: { id: STRANGER, first_name: 'Guest' }, text: '/start' } });
      await drain();
      expect(sent.slice(-3).map((x) => x.text).join('\n')).toMatch(/Hi Guest! Welcome to Setia, Team Sound & Light[\s\S]*what needs you/);
      const { data: joined } = await db.from('telegram_links').select('user_id').eq('telegram_user_id', STRANGER).single();
      await db.from('telegram_links').delete().eq('telegram_user_id', STRANGER);
      await db.from('memberships').delete().eq('user_id', (joined as { user_id: string }).user_id);
      await db.auth.admin.deleteUser((joined as { user_id: string }).user_id);

      expect((await say({ text: '/gear 19 dec' })).text).toMatch(/Kara II element: none left/);

      await voice(process.env.LIVE_A!);
      const first = await untilDraft();
      console.log(`QUESTIONS ON NOTE A: ${first.asked}`);
      expect(first.draft.text).toContain('Sat 19 Dec');
      expect(first.draft.text).toMatch(/Kara II element: need 12 more/);
      expect(first.draft.text).toMatch(/LightWave \(in-house partner\) can cover/);
      expect(first.draft.text.split('\n').length).toBeLessThan(26);
      const full = await tap(first.draft.buttons.find((b) => b.data.startsWith('ls:'))!.data);
      expect(full.text).toMatch(/LED wall P3\.9 × 21 sqm/);
      expect(full.text).toMatch(/Moving head spot × 6/);
      expect(full.text).toMatch(/Wireless handheld mic.*× 4/);
      expect(full.text).toContain('Payment plan:');

      await tap(first.approve);
      const pdf = sent.filter((s) => s.kind === 'doc').at(-1)!;
      const reply = sent.filter((x) => x.kind === 'text' && x.text.startsWith('Hi! Thank you for considering')).at(-1)!;
      expect(reply.text).toContain('Team Sound & Light');
      expect(reply.text).toMatch(/Total: RM29,111\.20 \(including SST\)/);
      expect(reply.text).toContain('50% deposit to confirm your date: RM14,556.00');
      expect(reply.text).not.toMatch(/\(Shure|per person per day|Client [A-Z]|balance RM29/);
      expect(pdf.buttons.map((b) => b.label)).toEqual(['✏️ Change something', '💵 Money received']);

      const asked = await tap(pdf.buttons[1]!.data);
      const paid = await tap(asked.buttons[0]!.data);
      expect(paid.text).toContain('the date and gear are now locked');
      expect((await tap(asked.buttons[0]!.data)).text).toContain('Already recorded');

      await voice(process.env.LIVE_B!, { reply_to_message: { message_id: pdf.id } });
      const second = await untilDraft();
      console.log(`QUESTIONS ON NOTE B: ${second.asked}`);
      expect(second.draft.text).toMatch(/Wireless handheld mic.* 4 → 6/);
      expect(second.draft.text).toMatch(/➕ Setup day Fri 18 Dec/);
      expect(second.draft.text).toContain('still to collect');
      await tap(second.approve);
      expect(sent.filter((s) => s.kind === 'doc')).toHaveLength(2);

      // discount on request
      const pdf2 = sent.filter((x) => x.kind === 'doc').at(-1)!;
      await say({ text: 'Client minta diskaun RM2000, boleh?', reply_to_message: { message_id: pdf2.id } });
      const disc = await untilDraft();
      expect(disc.draft.text).toMatch(/🏷 Discount RM2,000/);
      expect(disc.draft.text).toMatch(/Total RM43,337\.20 → RM41,207\.61 \(−RM2,130\)/);
      await tap(disc.approve);
      expect(sent.filter((x) => x.kind === 'doc')).toHaveLength(3);
      expect(first.draft.text).toContain('MITEC');

      expect((await say({ text: '/out' })).text).toContain('Out today');
      expect((await say({ text: '/money' })).text).toContain('Coming up');
      expect((await say({ text: '/supplier lighting' })).text).toContain('1. LightWave');
      expect((await say({ text: '/kerja' })).text).toContain('Tap a number');
      await say({ text: 'hi' });
      expect(sent.slice(-2).map((s) => s.text).join('\n')).toMatch(/Good (morning|afternoon|evening)[^!]*! Here’s what needs you/);
      const dates = await say({ text: '📅 Is my gear free?' });
      expect((await tap(dates.buttons[0]!.data)).text).toMatch(/^📅 \w+ \d+ \w+ 20\d\d/);
      await tap(dates.buttons.at(-1)!.data);
      expect((await say({ text: '19 dec', reply_to_message: { message_id: 1, text: sent.at(-1)!.text } })).text).toContain('19 Dec 2026');
      const types = await say({ text: '📞 Who can lend gear?' });
      expect((await tap(types.buttons[0]!.data)).text).toContain('1. LightWave');
      const list = await say({ text: '📋 My jobs' });
      const job = await tap(list.buttons[0]!.data);
      const change = await tap(job.buttons.find((b) => b.data.startsWith('ch:'))!.data);
      expect(change.text).toContain('What changed');
      expect((await say({ text: '🚚 Out and due back' })).text).toContain('Out today');
      expect((await say({ text: '💵 Cashflow' })).text).toMatch(/Collected: RM[\d,]+[\s\S]*Coming up \(next 6 weeks\)/);

      // typed shortcuts
      expect((await say({ text: 'is kara free 19 dec?' })).text).toMatch(/19 Dec 2026[\s\S]*Kara II element: (none left|overbooked)/);
      expect((await say({ text: "what's out today" })).text).toContain('Out today');
      const pay = await say({ text: 'mitec dinner paid 1000' });
      expect(pay.text).toContain('Record RM1,000.00');
      expect((await tap(pay.buttons[0]!.data)).text).toContain('Got it — RM1,000.00 received');

      // gear shortage: quote only what is free, then undo it
      const trim = second.draft.buttons.find((b) => b.data.startsWith('rq:') && b.label.includes('Moving head'));
      expect(trim, 'trim button for moving heads').toBeTruthy();
      const trimmed = await tap(trim!.data);
      expect(trimmed.text).toMatch(/Moving head spot 6 → 4/);
      expect(trimmed.text).not.toMatch(/Kara II line array package ·/);
      const undo = trimmed.buttons.find((b) => b.data.startsWith('rv:'))!;
      const undone = await tap(undo.data);
      expect(undone.text).toContain('Change undone');
      expect(undone.text).toContain('RM41,207.61');
      expect(undone.text).toMatch(/💰 Total RM41,207\.61 \(unchanged\)/);
      expect(undone.text).toContain('back to the quote the client already has');

      // job card and running log
      const jobs = await say({ text: '📋 My jobs' });
      const mitecIndex = jobs.text.split('\n').filter((l) => /^\d+\. /.test(l)).findIndex((l) => l.includes('MITEC'));
      const card = await tap(jobs.buttons[mitecIndex >= 0 ? mitecIndex : 0]!.data);
      if (mitecIndex >= 0) {
        expect(card.text).toMatch(/Received RM[\d,.]+ · Balance/);
        const log = await tap(card.buttons.find((b) => b.data.startsWith('lg:'))!.data);
        expect(log.text).toMatch(/Voice note[\s\S]*You approved v1[\s\S]*Payment received[\s\S]*Change undone/);
      }
    } finally {
      const { data: made } = await db.from('jobs').select('id').eq('workspace_id', workspaceId).gte('created_at', started);
      for (const j of (made ?? []) as { id: string }[]) await db.rpc('delete_job', { p_job: j.id });
      await db.from('telegram_links').delete().eq('telegram_user_id', CHAT);
      vi.unstubAllGlobals();
    }
  });
});
