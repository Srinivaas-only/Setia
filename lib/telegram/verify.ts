/**
 * lib/telegram/verify.ts — webhook secret constant-time check + update
 * de-dupe helpers (TECH §7.1, B41).
 *
 * Constant-time compare via crypto.timingSafeEqual (both buffers padded to
 * equal length so timing never leaks the length).
 */

import { timingSafeEqual } from 'node:crypto';
import { getAdminClient } from '@/lib/db/admin';

/** Constant-time secret comparison (X-Telegram-Bot-Api-Secret-Token). */
export function secretMatches(header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  const len = Math.max(a.length, b.length);
  const pa = Buffer.alloc(len, 0);
  const pb = Buffer.alloc(len, 0);
  a.copy(pa);
  b.copy(pb);
  return timingSafeEqual(pa, pb);
}

/**
 * De-dupe: insert update_id on conflict do nothing. Returns true when the
 * row was NEW (process it); false when it already existed (Telegram resend
 * — return 200 immediately and do nothing).
 */
export async function claimUpdateId(updateId: number): Promise<boolean> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('telegram_updates')
    .upsert({ update_id: updateId }, { onConflict: 'update_id', ignoreDuplicates: true })
    .select('update_id');
  if (error) {
    // connection problems: treat as new (Telegram retries are idempotent
    // through the pipeline's own run creation)
    return true;
  }
  return (data ?? []).length > 0;
}
