/**
 * B42 tests — intake handlers with injected fake deps (no Telegram, no DB).
 * Acceptance (BUILD_PLAN): "Unit tests feed recorded updates of all three
 * shapes → inbound row + run created".
 */

import { describe, it, expect, vi } from 'vitest';

import { handleUpdate, recordOutbound, type HandlerDeps, type TgUpdate } from '../handlers';
import { detectAudioShape, normaliseMime, formatDraftMessage, formatQuestionMessage, MAX_AUDIO_BYTES } from '../format';
import { priceQuote } from '@/lib/engine/pricing';
import { MITEC_V1 } from '@/lib/domain/__tests__/domain.test';
import { demoAVCatalogue, demoAVRules } from '@/lib/engine/__tests__/fixtures/demo-av';

// ---------------------------------------------------------------------------
// fake deps: in-memory tables + recorded sends

function makeDeps(opts: { linked?: boolean; replyToJob?: boolean } = {}): { deps: HandlerDeps; sent: { chatId: number; text: string }[]; afterWork: number[]; inserts: Record<string, Record<string, unknown>[]> } {
  const sent: { chatId: number; text: string }[] = [];
  const afterWork: number[] = [];
  const inserts: Record<string, Record<string, unknown>[]> = { inbound_messages: [], pipeline_runs: [], telegram_links: [], telegram_outbound: [], telegram_link_codes: [] };
  const links = opts.linked === false ? [] : [{ workspace_id: 'ws-1', user_id: 'u-1' }];
  const outbound = opts.replyToJob ? [{ chat_id: 100, message_id: 55, job_id: 'job-1' }] : [];

  const deps = {
    db: {
      from: (table: string) => ({
        select: (_cols: string) => ({
          eq: (_c: string, _v: unknown) => ({
            eq: (_c2: string, _v2: unknown) => ({
              maybeSingle: async () => ({
                data:
                  table === 'telegram_links' ? links[0] ?? null
                  : table === 'telegram_outbound' ? outbound[0] ?? null
                  : table === 'telegram_link_codes' ? { workspace_id: 'ws-1', user_id: 'u-1', expires_at: new Date(Date.now() + 600_000).toISOString(), used_at: null }
                  : table === 'workspaces' ? { name: 'Demo AV Co' }
                  : table === 'jobs' ? { title: 'MITEC dinner', status: 'draft_ready' }
                  : null,
              }),
            }),
            maybeSingle: async () => ({
              data:
                table === 'telegram_links' ? links[0] ?? null
                : table === 'telegram_outbound' ? outbound[0] ?? null
                : table === 'telegram_link_codes' ? { workspace_id: 'ws-1', user_id: 'u-1', expires_at: new Date(Date.now() + 600_000).toISOString(), used_at: null }
                : table === 'workspaces' ? { name: 'Demo AV Co' }
                : null,
            }),
          }),
        }),
        insert: (row: Record<string, unknown>) => {
          (inserts[table] ??= []).push(row); // real supabase inserts eagerly
          return {
            select: async () => ({ data: { id: `id-${(inserts[table] ?? []).length}` } }),
          };
        },
        update: (row: Record<string, unknown>) => ({
          eq: async (_c: string, _v: unknown) => {
            (inserts[`${table}:update`] ??= []).push(row);
            return { data: null };
          },
        }),
      }),
      rpc: async (_fn: string, args: Record<string, unknown>) => ({ data: !(args.p_limit === 0) }),
    },
    sendMessage: async (chatId: number, text: string) => {
      sent.push({ chatId, text });
      return { message_id: sent.length };
    },
    runAfter: (fn: () => Promise<void>) => {
      afterWork.push(1);
      void fn;
    },
    botUsername: 'setia_test_bot',
  } as unknown as HandlerDeps;
  return { deps, sent, afterWork, inserts };
}

/** Indexed access helper (noUncheckedIndexedAccess). */
const get = (ins: Record<string, Record<string, unknown>[]>, key: string): Record<string, unknown>[] => ins[key] ?? [];

const chat = { id: 100 };

describe('intake shapes (§7.1: voice, audio, document, video_note)', () => {
  it('voice → AudioShape voice + audio/ogg', () => {
    const shape = detectAudioShape({ voice: { file_id: 'f1', file_size: 1000, mime_type: 'audio/ogg' } });
    expect(shape!.kind).toBe('voice');
    expect(normaliseMime(shape)).toBe('audio/ogg');
  });
  it('document with .opus file_name → document + normalised audio/ogg', () => {
    const shape = detectAudioShape({ document: { file_id: 'f2', file_size: 2000, mime_type: '', file_name: 'audio.opus' } });
    expect(shape!.kind).toBe('document');
    expect(normaliseMime(shape)).toBe('audio/ogg');
  });
  it('document with audio mime → document', () => {
    const shape = detectAudioShape({ document: { file_id: 'f3', file_size: 2000, mime_type: 'audio/ogg', file_name: 'x.bin' } });
    expect(shape!.kind).toBe('document');
  });
  it('document with a non-audio file → null (ignored)', () => {
    const shape = detectAudioShape({ document: { file_id: 'f4', file_size: 2000, mime_type: 'application/pdf', file_name: 'doc.pdf' } });
    expect(shape).toBeNull();
  });
  it('audio (WhatsApp forward) → audio shape', () => {
    const shape = detectAudioShape({ audio: { file_id: 'f5', file_size: 3000, mime_type: 'audio/mpeg', file_name: 'note.mp3' } });
    expect(shape!.kind).toBe('audio');
    expect(normaliseMime(shape)).toBe('audio/mpeg');
  });
  it('video_note → video_note + audio/mp4 mime', () => {
    const shape = detectAudioShape({ video_note: { file_id: 'f6', file_size: 4000 } });
    expect(shape!.kind).toBe('video_note');
    expect(normaliseMime(shape)).toBe('audio/mp4');
  });
});

describe('handleUpdate — voice/audio/document/text (B42 acceptance)', () => {
  it('voice message → inbound row + queued run + ack', async () => {
    const { deps, sent, inserts, afterWork } = makeDeps();
    const out = await handleUpdate(deps, {
      update_id: 1,
      message: { message_id: 10, chat, from: { id: 7 }, voice: { file_id: 'f1', file_size: 1000, mime_type: 'audio/ogg' } },
    });
    expect(out).toBe('new_queued');
    expect(inserts.inbound_messages ?? []).toHaveLength(1);
    expect(get(inserts, "inbound_messages")[0]!.kind).toBe('voice');
    expect(get(inserts, "inbound_messages")[0]!.audio_mime).toBe('audio/ogg');
    expect(inserts.pipeline_runs ?? []).toHaveLength(1);
    expect(get(inserts, "pipeline_runs")[0]!.kind).toBe('auto');
    expect(get(inserts, "pipeline_runs")[0]!.status).toBe('queued');
    // ack sent (bilingual)
    expect(sent[0]!.text).toContain('Diterima');
    // heavy work registered via after() (not awaited)
    expect(afterWork).toHaveLength(1);
  });

  it('audio (WhatsApp forward) → inbound row + run', async () => {
    const { deps, inserts } = makeDeps();
    const out = await handleUpdate(deps, {
      update_id: 2,
      message: { message_id: 11, chat, from: { id: 7 }, audio: { file_id: 'f5', file_size: 3000, mime_type: 'audio/mpeg', file_name: 'note.mp3' } },
    });
    expect(out).toBe('new_queued');
    expect(get(inserts, "inbound_messages")[0]!.audio_mime).toBe('audio/mpeg');
  });

  it('document (.opus) → inbound row + run + normalised mime', async () => {
    const { deps, inserts } = makeDeps();
    const out = await handleUpdate(deps, {
      update_id: 3,
      message: { message_id: 12, chat, from: { id: 7 }, document: { file_id: 'f2', file_size: 2000, mime_type: '', file_name: 'audio.opus' } },
    });
    expect(out).toBe('new_queued');
    expect(get(inserts, "inbound_messages")[0]!.audio_mime).toBe('audio/ogg');
  });

  it('text (not a command) → inbound row + run', async () => {
    const { deps, inserts } = makeDeps();
    const out = await handleUpdate(deps, {
      update_id: 4,
      message: { message_id: 13, chat, from: { id: 7 }, text: 'Salam, saya nak quote' },
    });
    expect(out).toBe('new_queued');
    expect(get(inserts, "inbound_messages")[0]!.kind).toBe('text');
  });

  it('reply-to a Setia job message → change run', async () => {
    const { deps, inserts } = makeDeps({ replyToJob: true });
    const out = await handleUpdate(deps, {
      update_id: 5,
      message: { message_id: 14, chat, from: { id: 7 }, text: 'update sikit', reply_to_message: { message_id: 55 } },
    });
    expect(out).toBe('change_queued');
    expect(get(inserts, "pipeline_runs")[0]!.kind).toBe('change');
  });

  it('oversized audio (> 20 MB) → too-large reply, no rows', async () => {
    const { deps, sent, inserts } = makeDeps();
    const out = await handleUpdate(deps, {
      update_id: 6,
      message: { message_id: 15, chat, from: { id: 7 }, voice: { file_id: 'f1', file_size: MAX_AUDIO_BYTES + 1 } },
    });
    expect(out).toBe('too_large');
    expect(sent[0]!.text).toContain('20 MB');
    expect(inserts.inbound_messages ?? []).toHaveLength(0);
  });

  it('unknown user → link instructions, nothing processed', async () => {
    const { deps, sent, inserts } = makeDeps({ linked: false });
    const out = await handleUpdate(deps, {
      update_id: 7,
      message: { message_id: 16, chat, from: { id: 8 }, text: 'hello' },
    });
    expect(out).toBe('unknown_user');
    expect(sent[0]!.text).toContain('/start');
    expect(inserts.inbound_messages ?? []).toHaveLength(0);
  });

  it('/start with a valid code → linked', async () => {
    const { deps, sent, inserts } = makeDeps({ linked: false });
    const out = await handleUpdate(deps, {
      update_id: 8,
      message: { message_id: 17, chat, from: { id: 8 }, text: '/start 123456' },
    });
    expect(out).toBe('linked');
    expect(inserts.telegram_links ?? []).toHaveLength(1);
    expect(sent[0]!.text).toContain('Linked to');
  });

  it('rate limited → rate_limited (no run)', async () => {
    const { deps, inserts } = makeDeps();
    (deps.db.rpc as unknown as ReturnType<typeof vi.fn>) = vi.fn(async () => ({ data: false }));
    const out = await handleUpdate(deps, {
      update_id: 9,
      message: { message_id: 18, chat, from: { id: 7 }, text: 'quote please' },
    });
    expect(out).toBe('rate_limited');
    expect(inserts.pipeline_runs ?? []).toHaveLength(0);
  });
});

describe('message formats (§7.1)', () => {
  const result = priceQuote({ spec: MITEC_V1, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });

  it('draft card: short summary, exact total and deposit, details one tap away', () => {
    const { text, replyMarkup } = formatDraftMessage(MITEC_V1, result, 'Client A', { versionId: crypto.randomUUID(), jobId: crypto.randomUUID() });
    const lines = text.split('\n');
    expect(lines[0]).toBe('📋 Quote v1 — MITEC dinner, 1,500 pax');
    expect(lines[1]).toBe('Mon 14 Dec · MITEC, KL · 1,500 pax');
    expect(text).toContain('💰 Total RM47,900.00');
    expect(text).toContain('incl. SST RM2,900');
    expect(text).toContain('🔒 Deposit to lock the date: RM22,500.00');
    expect(text).toMatch(/What it covers:\n• Equipment RM/);
    expect(text).not.toMatch(/margin|clashes|Subtotal/);
    expect(lines.length).toBeLessThan(16);
    const labels = replyMarkup.inline_keyboard.flat().map((b) => b.text);
    expect(labels[0]).toBe('✅ Approve — send me the reply & PDF');
    expect(labels).toContain('📄 Full price list');
    expect(labels).toContain('✏️ Change something');
    for (const btn of replyMarkup.inline_keyboard.flat()) {
      if (btn.callback_data) expect(new TextEncoder().encode(btn.callback_data).length).toBeLessThanOrEqual(64);
    }
  });

  it('question message builds inline options with qa: callbacks ≤ 64 bytes', () => {
    const { text, replyMarkup } = formatQuestionMessage({
      id: '12345678-1234-1234-1234-123456789abc',
      question: 'Which size did they mean?',
      options: [
        { id: 'o1', label: 'Standard 6m × 3.5m P4.8' },
        { id: 'o2', label: 'Widescreen 10m × 3.5m P4.8' },
      ],
    });
    expect(text).toBe('Which size did they mean?');
    expect(replyMarkup.inline_keyboard).toHaveLength(2);
    for (const row of replyMarkup.inline_keyboard) {
      expect((row[0]?.callback_data ?? '').startsWith('qa:')).toBe(true);
      expect(new TextEncoder().encode(row[0]?.callback_data ?? '').length).toBeLessThanOrEqual(64);
    }
  });
});

describe('recordOutbound (reply routing)', () => {
  it('records chat_id + message_id + workspace + job', async () => {
    const { deps, inserts } = makeDeps();
    await recordOutbound(deps, 100, 42, 'ws-1', 'job-9');
    expect(inserts.telegram_outbound ?? []).toHaveLength(1);
    expect(get(inserts, "telegram_outbound")[0]).toMatchObject({ chat_id: 100, message_id: 42, workspace_id: 'ws-1', job_id: 'job-9' });
  });
});

describe('owner commands', () => {
  it('routes /gear with its argument to the command handler, without creating a note', async () => {
    const { deps, sent, inserts } = makeDeps();
    const command = vi.fn(async () => 'Gear on Sat 19 Dec');
    const out = await handleUpdate({ ...deps, command }, { update_id: 90, message: { message_id: 90, chat, from: { id: 7 }, text: '/gear 19 dec' } });
    expect(out).toBe('command_gear');
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ name: 'gear', args: '19 dec', workspaceId: 'ws-1' }));
    expect(sent[0]!.text).toBe('Gear on Sat 19 Dec');
    expect(inserts.inbound_messages ?? []).toHaveLength(0);
  });
});
