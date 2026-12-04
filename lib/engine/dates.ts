/**
 * dates.ts — ISO date helpers (TECH §5.2).
 * Dates are 'YYYY-MM-DD' strings in Asia/Kuala_Lumpur; ranges inclusive.
 * Implemented with pure UTC arithmetic — no timezone conversion, no Date.now().
 */

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Days since 1970-01-01 (UTC floor). Throws on non-ISO input. */
function toEpochDays(iso: string): number {
  if (!ISO_RE.test(iso)) throw new Error(`Invalid ISO date: ${iso}`);
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid ISO date: ${iso}`);
  return Math.floor(ms / 86400000);
}

/** Inverse of toEpochDays. */
function fromEpochDays(days: number): string {
  return new Date(days * 86400000).toISOString().slice(0, 10);
}

/** addDays('2026-12-14', -2) === '2026-12-12'. Integer steps only. */
export function addDays(iso: string, days: number): string {
  if (!Number.isInteger(days)) throw new Error('days must be an integer');
  return fromEpochDays(toEpochDays(iso) + days);
}

/** Every day from start to end inclusive. Throws if end < start. */
export function eachDay(start: string, end: string): string[] {
  const s = toEpochDays(start);
  const e = toEpochDays(end);
  if (e < s) throw new Error(`eachDay: end ${end} before start ${start}`);
  const out: string[] = [];
  for (let d = s; d <= e; d++) out.push(fromEpochDays(d));
  return out;
}

/** Weekday of an ISO date where 0=Sunday..6=Saturday. */
export function dayOfWeek(iso: string): number {
  return new Date(toEpochDays(iso) * 86400000).getUTCDay();
}

/** Is `iso` a `weekday` (0=Sun..6=Sat)? */
export function isWeekday(iso: string, weekday: number): boolean {
  return dayOfWeek(iso) === weekday;
}

/** Inclusive overlap of two [start, end] ranges. */
export function rangeOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return toEpochDays(aStart) <= toEpochDays(bEnd) && toEpochDays(bStart) <= toEpochDays(aEnd);
}

/** Sort + de-duplicate a list of ISO dates. */
export function uniqueSorted(dates: string[]): string[] {
  return [...new Set(dates)].sort();
}

/** ISO string for "today" — injected by callers, never Date.now() here (purity). */
export function isoFromEpochMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
