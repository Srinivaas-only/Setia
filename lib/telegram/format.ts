/**
 * lib/telegram/format.ts — message + inline keyboard builders (TECH §7.1, B42).
 * Draft summary format (plain text, parse_mode HTML) per §7.1. Callback
 * data ≤ 64 bytes asserted at build time.
 *
 * Money rule: amounts come from engine totals via formatRM only.
 */

import { formatRM } from '@/lib/engine/money';
import type { QuoteResult } from '@/lib/engine/types';
import type { JobSpec } from '@/lib/domain/jobspec';
import type { QuoteDiff } from '@/lib/engine/diff';

/** Detect the audio shape of a message (voice | audio | document | video_note | null). */
export type AudioShape =
  | { kind: 'voice'; file_id: string; file_size: number | undefined; mime: string }
  | { kind: 'audio'; file_id: string; file_size: number | undefined; mime: string; file_name: string | undefined }
  | { kind: 'document'; file_id: string; file_size: number | undefined; mime: string; file_name: string | undefined }
  | { kind: 'video_note'; file_id: string; file_size: number | undefined }
  | null;

const AUDIO_EXTENSIONS = ['.opus', '.ogg', '.oga', '.m4a', '.mp3', '.wav', '.webm'];

export function detectAudioShape(msg: {
  voice?: { file_id: string; file_size?: number; mime_type?: string };
  audio?: { file_id: string; file_size?: number; mime_type?: string; file_name?: string };
  document?: { file_id: string; file_size?: number; mime_type?: string; file_name?: string };
  video_note?: { file_id: string; file_size?: number };
}): AudioShape {
  if (msg.voice) {
    return { kind: 'voice', file_id: msg.voice.file_id, file_size: msg.voice.file_size, mime: msg.voice.mime_type ?? 'audio/ogg' };
  }
  if (msg.audio) {
    return { kind: 'audio', file_id: msg.audio.file_id, file_size: msg.audio.file_size, mime: msg.audio.mime_type ?? 'audio/mpeg', file_name: msg.audio.file_name };
  }
  if (msg.video_note) {
    return { kind: 'video_note', file_id: msg.video_note.file_id, file_size: msg.video_note.file_size };
  }
  if (msg.document) {
    const mime = msg.document.mime_type ?? '';
    const name = (msg.document.file_name ?? '').toLowerCase();
    const isAudio = mime.startsWith('audio/') || AUDIO_EXTENSIONS.some((ext) => name.endsWith(ext));
    if (isAudio) {
      return { kind: 'document', file_id: msg.document.file_id, file_size: msg.document.file_size, mime, file_name: msg.document.file_name };
    }
  }
  return null;
}

/** Normalised mime for storage (§7.1: .opus → audio/ogg; video_note → audio/mp4). */
export function normaliseMime(shape: AudioShape): string {
  if (!shape) return 'audio/ogg';
  if (shape.kind === 'video_note') return 'audio/mp4';
  if (shape.kind === 'voice') return 'audio/ogg';
  const name = (shape.file_name ?? '').toLowerCase();
  if (shape.mime === 'audio/opus' || name.endsWith('.opus')) return 'audio/ogg';
  return shape.mime || 'audio/ogg';
}

/** 20 MB guard (bot download cap). */
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

/** Draft message format (§7.1). Callback data ≤ 64 bytes. */
export type InlineButton = { text: string; callback_data?: string; url?: string };

export type CardOptions = {
  version?: number;
  versionId?: string;
  jobId?: string;
  appUrl?: string;
  notApplied?: string[];
  /** instalment lines, e.g. 50/30/20 */
  plan?: string[];
  /** diff cards: offer to undo the change */
  undo?: boolean;
  /** stock codes a single quote line uses one-for-one, so the line can be trimmed */
  trimmable?: string[];
};

const TELEGRAM_LIMIT = 3900;

const clip = (text: string): string => (text.length > TELEGRAM_LIMIT ? `${text.slice(0, TELEGRAM_LIMIT)}\n…` : text);

function cardButtons(result: QuoteResult, opts: CardOptions): { inline_keyboard: InlineButton[][] } {
  const version = opts.version ?? 1;
  const row: InlineButton[] = [];
  if (result.can_approve) {
    const cb = `ap:${opts.versionId ?? '00000000-0000-0000-0000-000000000000'}`;
    if (new TextEncoder().encode(cb).length > 64) throw new Error('callback_data exceeds 64 bytes');
    row.push({ text: `Approve v${version}`, callback_data: cb });
  }
  // Telegram rejects non-public button URLs
  const base = opts.appUrl ?? 'https://example.com';
  if (base.startsWith('https://')) {
    row.push({ text: 'Open in console', url: `${base}/console${opts.jobId ? `/jobs/${opts.jobId}` : ''}` });
  }
  const rows = row.length ? [row] : [];
  if (opts.jobId) {
    // one tap per gear shortage: quote only what is free, or find someone to lend it
    const short = (result.capacity?.items ?? []).filter((i) => i.max_shortfall > 0);
    for (const i of short.filter((x) => opts.trimmable?.includes(x.inventory_code)).slice(0, 2)) {
      const worst = result.capacity!.rows.filter((r) => r.inventory_code === i.inventory_code).sort((a, b) => b.shortfall - a.shortfall)[0]!;
      const free = Math.max(0, worst.needed - worst.shortfall);
      const cb = `rq:${opts.jobId}:${i.inventory_code}`;
      if (new TextEncoder().encode(cb).length <= 64) rows.push([{ text: `📉 Quote only ${free} ${i.name}`.slice(0, 60), callback_data: cb }]);
    }
    if (short.length) rows.push([{ text: '📞 Find sub-rent', callback_data: 'm:supall' }]);
    const tail: InlineButton[] = [{ text: '✏️ Change something', callback_data: `ch:${opts.jobId}` }];
    if (opts.undo && opts.versionId) tail.push({ text: '↩️ Undo this change', callback_data: `rv:${opts.versionId}` });
    rows.push(tail);
  }
  return { inline_keyboard: rows };
}

const shortDay = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** Gaps and clashes the owner must see before approving. */
function alertLines(result: QuoteResult): string[] {
  const out: string[] = [];
  for (const u of result.unpriced) out.push(`⚠ No price yet: "${u.free_text}" (${u.reason.toLowerCase().replaceAll('_', ' ')})`);
  for (const i of result.capacity?.items ?? []) {
    if (i.max_shortfall === 0) continue; // 'tight' is not a shortfall
    const days = i.dates_short.map(shortDay).join(', ');
    const call = i.subrent ? ` → call ${i.subrent.supplier_label} for ${i.subrent.quantity} (≈${formatRM(i.subrent.total_cost_sen)})` : ' → no sub-rental source';
    out.push(`⚠ ${i.name}: short ${i.max_shortfall} on ${days}${call}`);
  }
  for (const w of result.warnings) if (w.severity !== 'info' && !w.code.startsWith('CAPACITY')) out.push(`⚠ ${w.message}`);
  if (!result.can_approve) out.push('Fix the gaps (reply with the details) before approval.');
  return out;
}

export function formatDraftMessage(spec: JobSpec, result: QuoteResult, clientLabel: string, opts: CardOptions = {}): { text: string; replyMarkup: { inline_keyboard: InlineButton[][] } } {
  const t = result.totals;
  const categoryTotals = new Map<string, number>();
  for (const line of result.lines) {
    categoryTotals.set(line.category, (categoryTotals.get(line.category) ?? 0) + line.amount_sen);
  }
  const categoryLines = Array.from(categoryTotals.entries())
    .map(([category, sen]) => `${category.charAt(0).toUpperCase() + category.slice(1)} ${formatRM(sen)}`)
    .join(' · ');

  const clashCount = result.capacity?.items.filter((i) => i.worst_status === 'clash').length ?? 0;
  const marginBps = result.margin ? Math.round((1 - result.margin.cost_sen / Math.max(1, result.margin.revenue_sen)) * 10_000) : null;
  const dateLabel = spec.show_dates.join(', ') || '(date TBC)';
  const venue = spec.venue?.label ?? '';

  const items = result.lines.map((l) => {
    const qty = l.kind === 'item' ? ` × ${l.quantity}${l.unit_label ? ` ${l.unit_label}` : ''}${l.days && l.days > 1 ? ` × ${l.days} days` : ''}` : '';
    return `• ${l.name}${qty} — ${formatRM(l.amount_sen)}`;
  });
  const alerts = alertLines(result);

  const text = [
    `Draft v${opts.version ?? 1} · ${spec.title}`,
    `${dateLabel}${venue ? ` · ${venue}` : ''}${spec.pax ? ` · ${spec.pax} pax` : ''} · ${clientLabel}`,
    categoryLines,
    ...(t.discount_total_sen > 0 && spec.discount ? [`🏷 Discount ${formatRM(jobDiscountOf(result))} included`] : []),
    `Subtotal ${formatRM(t.subtotal_sen)} · SST ${formatRM(t.tax_sen)}`,
    `Total ${formatRM(t.total_sen)} · Deposit ${(t.deposit_rate_bps / 100).toFixed(0)}% ${formatRM(t.deposit_required_sen)}`,
    `${clashCount} clashes${marginBps !== null ? ` · margin ${(marginBps / 100).toFixed(1)}%` : ''}`,
    ...(opts.plan?.length ? ['', ...opts.plan] : []),
    '',
    ...items,
    ...(alerts.length ? ['', ...alerts] : []),
  ].join('\n');

  return { text: clip(text), replyMarkup: cardButtons(result, opts) };
}

/** The owner's job discount (multi-day discounts are part of line prices). */
function jobDiscountOf(result: QuoteResult): number {
  return Number(result.warnings.find((w) => w.code === 'JOB_DISCOUNT')?.data?.discount_sen ?? 0);
}

/** Before/after card for a change order. */
export function formatDiffMessage(
  spec: JobSpec,
  result: QuoteResult,
  diff: QuoteDiff,
  summary: string,
  opts: CardOptions = {},
): { text: string; replyMarkup: { inline_keyboard: InlineButton[][] } } {
  const money = (key: keyof QuoteDiff['totals'], label: string): string => {
    const m = diff.totals[key];
    const delta = m.delta === 0 ? '' : ` (${m.delta > 0 ? '+' : '−'}${formatRM(Math.abs(m.delta))})`;
    return `${label}: ${formatRM(m.before)} → ${formatRM(m.after)}${delta}`;
  };
  // a discount change touches every line; show it once instead
  const discountAfter = jobDiscountOf(result);
  const onlyRepriced = (l: QuoteDiff['lines'][number]) => l.change === 'changed' && l.fields.every((f) => f === 'amount_sen' || f === 'discount_sen');
  const discountChanged = diff.totals.discount_total_sen.delta !== 0 && diff.lines.some(onlyRepriced);
  const lines = diff.lines.filter((l) => !(discountChanged && onlyRepriced(l))).map((l) => {
    if (l.change === 'added') return `➕ ${l.name} ${formatRM(l.after!.amount_sen)}`;
    if (l.change === 'removed') return `➖ ${l.name} ${formatRM(l.before!.amount_sen)}`;
    return `✏️ ${l.name} ${formatRM(l.before!.amount_sen)} → ${formatRM(l.after!.amount_sen)}`;
  });
  const gear = diff.gear.map((g) => `${g.name} ${g.before} → ${g.after}`);
  const crew = diff.crew.map((c) => `${c.name} ${c.before_person_days} → ${c.after_person_days} person-days`);
  const datesChanged = diff.dates.show_before.join() !== diff.dates.show_after.join();
  const rehearsalChanged = diff.dates.rehearsal_before.join() !== diff.dates.rehearsal_after.join();
  const alerts = alertLines(result);

  const text = [
    `Change → draft v${opts.version ?? 2} · ${spec.title}`,
    summary,
    '',
    ...(datesChanged ? [`Date: ${diff.dates.show_before.join(', ') || '-'} → ${diff.dates.show_after.join(', ') || '-'}`] : []),
    ...(rehearsalChanged ? [`Rehearsal days: ${diff.dates.rehearsal_before.length} → ${diff.dates.rehearsal_after.length}`] : []),
    ...lines,
    ...(discountChanged ? [discountAfter > 0 ? `🏷 Discount now ${formatRM(discountAfter)}` : '🏷 Discount removed'] : []),
    '',
    money('subtotal_sen', 'Subtotal'),
    money('tax_sen', 'SST'),
    money('total_sen', 'Total'),
    money('deposit_required_sen', 'Deposit required'),
    `Paid so far: ${formatRM(result.totals.amount_paid_sen)}`,
    // with money already received, "before → after" would compare unlike balances
    result.totals.amount_paid_sen > 0 ? `Balance due now: ${formatRM(result.totals.balance_due_sen)}` : money('balance_due_sen', 'Balance due'),
    ...(opts.plan?.length ? ['', ...opts.plan] : []),
    ...(gear.length ? ['', 'Gear:', ...gear] : []),
    ...(crew.length ? ['', 'Crew:', ...crew] : []),
    ...(alerts.length ? ['', ...alerts] : []),
    ...(opts.notApplied?.length ? ['', `Not applied (please confirm): ${opts.notApplied.join('; ')}`] : []),
  ].join('\n');

  return { text: clip(text), replyMarkup: cardButtons(result, opts) };
}

/** Ack message (bilingual, < 3 s target). */
export const ACK_TEXT = '📋 Diterima — reading the request…';
export const ACK_VOICE = '🎧 Diterima — listening to the voice note…';

/** Too-large message. */
export const TOO_LARGE_TEXT = 'Fail terlalu besar (had 20 MB). Boleh hantar yang lebih pendek? / File too large (20 MB limit).';

/** Unknown-user linking instructions. */
export function linkInstructions(botUsername: string): string {
  return [
    'Hi! I’m Setia — a back-office secretary for event businesses. Forward me a client’s voice note and I’ll turn it into a priced quote using your own rate card.',
    '',
    `To connect your company, ask your Setia admin for a 6-digit code, then send: /start 123456 to @${botUsername}`,
  ].join('\n');
}

/** Question message with inline keyboard options (qa:{questionId}:{optionId}). */
export function formatQuestionMessage(question: { question: string; options: { id: string; label: string }[]; id: string }): { text: string; replyMarkup: { inline_keyboard: InlineButton[][] } } {
  const rows = question.options.map((o) => {
    const cb = `qa:${question.id}:${o.id}`;
    if (new TextEncoder().encode(cb).length > 64) throw new Error('callback_data exceeds 64 bytes');
    return [{ text: o.label.slice(0, 60), callback_data: cb }];
  });
  return { text: question.question, replyMarkup: { inline_keyboard: rows } };
}
