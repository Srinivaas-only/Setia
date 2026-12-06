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
  /** instalment lines, e.g. 50/30/20 (shown in the full list and the client reply) */
  plan?: string[];
  /** diff cards: offer to undo the change */
  undo?: boolean;
  /** stock codes a single quote line uses one-for-one, so the line can be trimmed */
  trimmable?: string[];
  /** category key → owner-facing label */
  categoryLabels?: Record<string, string>;
};

const TELEGRAM_LIMIT = 3900;

const clip = (text: string): string => (text.length > TELEGRAM_LIMIT ? `${text.slice(0, TELEGRAM_LIMIT)}\n…` : text);

/** Whole ringgit for scanning; exact sen live in the full list, the PDF and the console. */
const rm0 = (sen: number): string => `RM${Math.round(sen / 100).toLocaleString('en-US')}`;

const prettyDay = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function cardButtons(result: QuoteResult, opts: CardOptions): { inline_keyboard: InlineButton[][] } {
  const rows: InlineButton[][] = [];
  if (result.can_approve) {
    const cb = `ap:${opts.versionId ?? '00000000-0000-0000-0000-000000000000'}`;
    if (new TextEncoder().encode(cb).length > 64) throw new Error('callback_data exceeds 64 bytes');
    rows.push([{ text: `✅ Approve — send me the reply & PDF`, callback_data: cb }]);
  }
  if (opts.jobId) {
    // one tap per gear shortage: quote only what is free, or find someone to lend it
    const short = (result.capacity?.items ?? []).filter((i) => i.max_shortfall > 0);
    for (const i of short.filter((x) => opts.trimmable?.includes(x.inventory_code)).slice(0, 2)) {
      const worst = result.capacity!.rows.filter((r) => r.inventory_code === i.inventory_code).sort((a, b) => b.shortfall - a.shortfall)[0]!;
      const free = Math.max(0, worst.needed - worst.shortfall);
      const cb = `rq:${opts.jobId}:${i.inventory_code}`;
      if (new TextEncoder().encode(cb).length <= 64) rows.push([{ text: `📉 Quote only the ${free} free (${i.name})`.slice(0, 60), callback_data: cb }]);
    }
    const middle: InlineButton[] = [];
    if (opts.versionId) middle.push({ text: '📄 Full price list', callback_data: `ls:${opts.versionId}` });
    if (short.length) middle.push({ text: '📞 Who can lend gear?', callback_data: 'm:supall' });
    if (middle.length) rows.push(middle);
    const tail: InlineButton[] = [{ text: '✏️ Change something', callback_data: `ch:${opts.jobId}` }];
    if (opts.undo && opts.versionId) tail.push({ text: '↩️ Undo this change', callback_data: `rv:${opts.versionId}` });
    rows.push(tail);
  }
  return { inline_keyboard: rows };
}

/** Gear the company doesn't have enough of, in one short block. */
function shortageBlock(result: QuoteResult): string[] {
  const short = (result.capacity?.items ?? []).filter((i) => i.max_shortfall > 0);
  if (short.length === 0) return [];
  const days = [...new Set(short.flatMap((i) => i.dates_short))].sort().map(prettyDay).join(', ');
  const lines = short.slice(0, 4).map((i) => `• ${i.name}: need ${i.max_shortfall} more`);
  if (short.length > 4) lines.push(`• …and ${plural(short.length - 4, 'more item')}`);
  const who = new Map<string, number>();
  for (const i of short) if (i.subrent) who.set(i.subrent.supplier_label, (who.get(i.subrent.supplier_label) ?? 0) + 1);
  const ranked = [...who.entries()].sort((a, b) => b[1] - a[1]);
  const call = ranked.length === 0
    ? 'No sub-rent source on file for these.'
    : ranked.length === 1
      ? `${ranked[0]![0]} can cover all of it.`
      : `${ranked[0]![0]} can cover ${ranked[0]![1]} of these; ${ranked.slice(1).map(([n, k]) => `${n} the other ${k === 1 ? 'one' : k}`).join(', ')}.`;
  return ['', `⚠️ Not enough gear on ${days} — other jobs have it:`, ...lines, `→ ${call}`];
}

/** Things Setia could not price. */
function gapBlock(result: QuoteResult): string[] {
  if (result.unpriced.length === 0) return [];
  return [
    '',
    `❓ Couldn't price ${plural(result.unpriced.length, 'item')}:`,
    ...result.unpriced.map((u) => `• "${u.free_text}"`),
    'Tap “Change something” and tell me what it is, or say “remove it”.',
  ];
}

function headline(spec: JobSpec): string {
  const when = spec.show_dates.length ? spec.show_dates.map(prettyDay).join(' & ') : 'date not set';
  return [spec.title, `${when}${spec.venue ? ` · ${spec.venue.label}` : ''}${spec.pax ? ` · ${spec.pax.toLocaleString('en-US')} pax` : ''}`].join('\n');
}

export function categorySummary(result: QuoteResult, labels: Record<string, string> = {}): string[] {
  const totals = new Map<string, number>();
  for (const line of result.lines) totals.set(line.category, (totals.get(line.category) ?? 0) + line.amount_sen);
  return [...totals.entries()].filter(([, sen]) => sen > 0).map(([c, sen]) => `• ${labels[c] ?? c.charAt(0).toUpperCase() + c.slice(1)} ${rm0(sen)}`);
}

export function formatDraftMessage(spec: JobSpec, result: QuoteResult, _clientLabel: string, opts: CardOptions = {}): { text: string; replyMarkup: { inline_keyboard: InlineButton[][] } } {
  const t = result.totals;
  const discount = jobDiscountOf(result);
  const setup = result.rehearsal_dates.length ? [`Includes ${plural(result.rehearsal_dates.length, 'setup day')} (${result.rehearsal_dates.map(prettyDay).join(', ')})`] : [];
  const text = [
    `📋 Quote v${opts.version ?? 1} — ${headline(spec)}`,
    '',
    `💰 Total ${formatRM(t.total_sen)}`,
    `   incl. SST ${rm0(t.tax_sen)}${discount ? ` · after ${rm0(discount)} discount` : ''}`,
    `🔒 Deposit to lock the date: ${formatRM(t.deposit_required_sen)}`,
    ...setup,
    '',
    'What it covers:',
    ...categorySummary(result, opts.categoryLabels),
    ...shortageBlock(result),
    ...gapBlock(result),
  ].join('\n');
  return { text: clip(text), replyMarkup: cardButtons(result, opts) };
}

/** The owner's job discount (multi-day discounts are part of line prices). */
function jobDiscountOf(result: QuoteResult): number {
  return Number(result.warnings.find((w) => w.code === 'JOB_DISCOUNT')?.data?.discount_sen ?? 0);
}

const signed = (sen: number): string => (sen === 0 ? 'no change' : `${sen > 0 ? '+' : '−'}${rm0(Math.abs(sen))}`);

/** Before/after card for a change order. */
export function formatDiffMessage(
  spec: JobSpec,
  result: QuoteResult,
  diff: QuoteDiff,
  summary: string,
  opts: CardOptions = {},
): { text: string; replyMarkup: { inline_keyboard: InlineButton[][] } } {
  const total = diff.totals.total_sen;
  // with a job discount in play, show each change at its list price and the discount on its own line
  const atList = jobDiscountOf(result) > 0 || diff.totals.discount_total_sen.delta < 0;
  const deltaOf = (l: QuoteDiff['lines'][number]): number => (atList ? (l.after?.gross_sen ?? 0) - (l.before?.gross_sen ?? 0) : l.amount_delta_sen);
  const changes: string[] = [];
  const showBefore = diff.dates.show_before.join();
  if (showBefore !== diff.dates.show_after.join()) {
    changes.push(`📅 Date: ${diff.dates.show_before.map(prettyDay).join(', ') || 'none'} → ${diff.dates.show_after.map(prettyDay).join(', ') || 'none'}`);
  }
  const setupBefore = diff.dates.rehearsal_before.length;
  const setupAfter = diff.dates.rehearsal_after.length;
  if (setupBefore !== setupAfter) {
    const setupCost = diff.lines.filter((l) => (l.after ?? l.before)!.kind === 'rehearsal').reduce((n, l) => n + deltaOf(l), 0);
    const added = diff.dates.rehearsal_after.filter((d) => !diff.dates.rehearsal_before.includes(d));
    changes.push(
      setupAfter > setupBefore
        ? `➕ ${setupAfter - setupBefore === 1 ? 'Setup day' : `${setupAfter - setupBefore} setup days`}${added.length ? ` ${added.map(prettyDay).join(', ')}` : ''} · ${signed(setupCost)}`
        : `➖ ${setupBefore - setupAfter === 1 ? 'One setup day' : `${setupBefore - setupAfter} setup days`} removed · ${signed(setupCost)}`,
    );
  }
  // a discount change touches every line; show it once instead
  const onlyRepriced = (l: QuoteDiff['lines'][number]) => l.change === 'changed' && l.fields.every((f) => f === 'amount_sen' || f === 'discount_sen' || f === 'days');
  const discountChanged = diff.totals.discount_total_sen.delta !== 0 && diff.lines.some((l) => l.change === 'changed' && l.fields.every((f) => f === 'amount_sen' || f === 'discount_sen'));
  for (const l of diff.lines) {
    const line = (l.after ?? l.before)!;
    if (line.kind === 'rehearsal') continue;
    if (onlyRepriced(l) && (discountChanged || setupBefore !== setupAfter)) continue;
    // same gear, same price before discount: it only moved because the job discount was re-spread
    if (l.change === 'changed' && l.before!.gross_sen === l.after!.gross_sen && l.fields.every((f) => f === 'amount_sen' || f === 'discount_sen')) continue;
    const money = signed(deltaOf(l));
    if (l.change === 'added') changes.push(`➕ ${l.name}${line.kind === 'item' ? ` × ${l.after!.quantity}` : ''} · ${money}`);
    else if (l.change === 'removed') changes.push(`➖ ${l.name} · ${money}`);
    else if (l.before!.quantity !== l.after!.quantity) changes.push(`✏️ ${l.name} ${l.before!.quantity} → ${l.after!.quantity} · ${money}`);
    else changes.push(`✏️ ${l.name} · ${money}`);
  }
  if (discountChanged) {
    const now = jobDiscountOf(result);
    changes.push(now > 0 ? `🏷 Discount ${rm0(now)}` : '🏷 Discount removed');
  }
  const t = result.totals;
  const text = [
    `✏️ Quote v${opts.version ?? 2} — ${headline(spec)}`,
    ...(summary ? [summary] : []),
    '',
    'What changed (prices before SST):',
    ...(changes.length ? changes.slice(0, 10) : [total.delta === 0 ? '• Nothing — back to the quote the client already has' : '• Prices only']),
    ...(changes.length > 10 ? [`…and ${changes.length - 10} more (tap Full price list)`] : []),
    '',
    total.delta === 0 ? `💰 Total ${formatRM(total.after)} (unchanged)` : `💰 Total ${formatRM(total.before)} → ${formatRM(total.after)} (${signed(total.delta)})`,
    ...(t.amount_paid_sen > 0
      ? [`💵 Already paid ${formatRM(t.amount_paid_sen)} · still to collect ${formatRM(t.balance_due_sen)}`]
      : [`🔒 Deposit to lock the date: ${formatRM(t.deposit_required_sen)}`]),
    ...shortageBlock(result),
    ...gapBlock(result),
    ...(opts.notApplied?.length ? ['', `I wasn't sure about: ${opts.notApplied.join('; ')} — please say it again if needed.`] : []),
  ].join('\n');
  return { text: clip(text), replyMarkup: cardButtons(result, opts) };
}

/** Every line with its price, for the "Full price list" button. */
export function formatFullList(spec: JobSpec, result: QuoteResult, version: number, plan: string[], labels: Record<string, string> = {}): string {
  const t = result.totals;
  const byCat = new Map<string, QuoteResult['lines']>();
  for (const l of result.lines) byCat.set(l.category, [...(byCat.get(l.category) ?? []), l]);
  const body: string[] = [];
  for (const [cat, lines] of byCat) {
    body.push('', `${labels[cat] ?? cat.charAt(0).toUpperCase() + cat.slice(1)}`);
    for (const l of lines) {
      const qty = l.kind === 'item' ? ` × ${l.quantity}${l.unit_label && !['pcs', 'package', 'job'].includes(l.unit_label) ? ` ${l.unit_label}` : ''}${l.days && l.days > 1 ? `, ${l.days} days` : ''}` : '';
      body.push(`• ${l.kind === 'rehearsal' ? 'Setup day' : l.name}${qty} — ${formatRM(l.gross_sen)}`);
    }
  }
  return clip([
    `📄 Quote v${version} — ${spec.title}`,
    ...body,
    '',
    ...(t.discount_total_sen > 0 ? [`Discount −${formatRM(t.discount_total_sen)}`] : []),
    `Subtotal ${formatRM(t.subtotal_sen)}`,
    ...t.tax_lines.map((x) => `${x.label}: ${formatRM(x.tax_sen)}`),
    `Total ${formatRM(t.total_sen)}`,
    ...(plan.length ? ['', 'Payment plan:', ...plan] : []),
  ].join('\n'));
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
    // "Moving head spot (LX-SPOT)" → "Moving head spot": codes are for the system, not the owner
    return [{ text: o.label.replace(/\s*\([A-Z0-9-]{2,24}\)\s*$/, '').slice(0, 60), callback_data: cb }];
  });
  return { text: question.question, replyMarkup: { inline_keyboard: rows } };
}
