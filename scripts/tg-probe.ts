/**
 * scripts/tg-probe.ts — B34 (AI part). Telegram day-1 shape probe.
 *
 * A HUMAN runs this with the real bot token and forwards two voice notes
 * into the bot chat: (a) a Telegram voice note, (b) a WhatsApp voice note
 * shared into Telegram. The script polls getUpdates (no webhook set) and
 * records for each message whether it arrives as `voice`, `audio` or
 * `document`, plus mime_type / file_name, printing a Markdown table to
 * paste into docs/telegram-probe.md. NO audio is committed or saved.
 *
 * Usage: TELEGRAM_BOT_TOKEN=… npx tsx scripts/tg-probe.ts
 */

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;

if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN is not set. This script is human-run (B34); see handoff NEEDS USER.');
  process.exit(1);
}

const API = (method: string): string => `https://api.telegram.org/bot${TOKEN}/${method}`;

interface TgMessage {
  message_id: number;
  date: number;
  voice?: { duration: number; mime_type?: string; file_size?: number };
  audio?: { duration: number; mime_type?: string; file_name?: string; file_size?: number };
  document?: { mime_type?: string; file_name?: string; file_size?: number };
  video_note?: { duration: number };
  text?: string;
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

function describeMsg(m: TgMessage): string {
  if (m.voice) return `voice (mime ${m.voice.mime_type ?? '?'}, ${m.voice.duration}s)`;
  if (m.audio) return `audio (mime ${m.audio.mime_type ?? '?'}, file ${m.audio.file_name ?? '?'}, ${m.audio.duration}s)`;
  if (m.document) return `document (mime ${m.document.mime_type ?? '?'}, file ${m.document.file_name ?? '?'})`;
  if (m.video_note) return `video_note (${m.video_note.duration}s)`;
  if (m.text) return `text: "${m.text.slice(0, 40)}"`;
  return 'unknown shape';
}

async function main(): Promise<void> {
  console.info('tg-probe: polling getUpdates (no webhook). Forward (a) a Telegram voice note and (b) a WhatsApp voice note to the bot now. Press Ctrl+C when done.\n');

  let offset: number | undefined;
  const seen: { kind: string; text: string }[] = [];

  for (;;) {
    const url = `${API('getUpdates')}?timeout=25${offset !== undefined ? `&offset=${offset}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) {
      console.error(`getUpdates failed: ${res.status}`);
      process.exit(1);
    }
    const body = (await res.json()) as { ok: boolean; result: TgUpdate[] };
    for (const u of body.result ?? []) {
      offset = u.update_id + 1;
      if (!u.message) continue;
      const desc = describeMsg(u.message);
      console.info(`#${u.message.message_id}: ${desc}`);
      seen.push({ kind: desc.split(' (')[0]!, text: desc });
    }
    if (seen.length >= 2) {
      console.info('\n# Telegram probe results (B34) — paste into docs/telegram-probe.md\n');
      console.info('| Message | Shape | Detail |');
      console.info('|---|---|---|');
      seen.forEach((s, i) => console.info(`| ${i + 1} | ${s.kind} | ${s.text} |`));
      console.info('\n(No audio committed; raw files never downloaded.)');
      return;
    }
  }
}

main().catch((err: unknown) => {
  console.error('[tg-probe] FAILED:', err);
  process.exit(1);
});

export {};
