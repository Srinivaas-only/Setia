/**
 * money.ts — integer sen arithmetic (TECH §5.2).
 * All money is integer sen. Multiplication happens before any division.
 * Only percentage steps round: half-up away from zero, exactly once.
 * Pure: no Date, no randomness, no I/O.
 */

/**
 * Integer division rounding .5 away from zero.
 * `const q = Math.trunc(n / d); const r = n - q * d;
 *  return Math.abs(r) * 2 >= d ? q + Math.sign(n) : q;`
 * (n, d integers, d > 0)
 */
export function roundHalfUp(numerator: number, denominator: number): number {
  const q = Math.trunc(numerator / denominator);
  const r = numerator - q * denominator;
  return Math.abs(r) * 2 >= denominator ? q + Math.sign(numerator) : q;
}

/** `roundHalfUp(amount_sen * bps, 10000)` — the only way percentages apply. */
export function applyBps(amount_sen: number, bps: number): number {
  return roundHalfUp(amount_sen * bps, 10000);
}

/** `4500000 -> "RM45,000.00"; -150 -> "-RM1.50"` */
export function formatRM(sen: number): string {
  const sign = sen < 0 ? '-' : '';
  const abs = Math.abs(sen);
  const ringgit = Math.trunc(abs / 100);
  const senPart = (abs % 100).toString().padStart(2, '0');
  const ringgitStr = ringgit.toLocaleString('en-US');
  return `${sign}RM${ringgitStr}.${senPart}`;
}

/** `875 -> "8.8%"; 5000 -> "50%"` — tenths via roundHalfUp(bps, 10), drop `.0`. */
export function formatBps(bps: number): string {
  const tenths = roundHalfUp(bps, 10);
  const whole = Math.trunc(Math.abs(tenths) / 10);
  const frac = Math.abs(tenths % 10);
  const sign = tenths < 0 ? '-' : '';
  if (frac === 0) return `${sign}${whole}%`;
  return `${sign}${whole}.${frac}%`;
}

/**
 * Owner-typed RM amount → integer sen, or null when unparseable.
 * Accepts optional "RM"/"rm" prefix, thousands separators, 0–2 decimals
 * (a 3rd decimal rounds half-up once). Negative or malformed input is
 * rejected (payments must be positive; the form validates separately).
 * Pure: no Date, no randomness, no I/O.
 */
export function parseRMInput(text: string): number | null {
  const t = text.trim().replace(/^[Rr][Mm]\s*/, '').replace(/,/g, '');
  if (t === '') return null;
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}
