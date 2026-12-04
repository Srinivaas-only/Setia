/**
 * lib/ratelimit.ts — rl_hit RPC wrapper (TECH §11.4, B60). Keys:
 *  - sandbox IP:      `sbx:ip:{sha256(ip+salt)}` (5 live runs/h, 20/day)
 *  - sandbox global:  `sbx:global` (500/day, 15/min via sbx:global:min)
 *  - cached samples:  `sbx:cache:{ip hash}` (60 req/min)
 *  - workspace runs:  `ws:{id}` (60/h — used by /api/ingest)
 * Returns false when the limit is hit (429 + retry_after upstream).
 */

import { createHash } from 'node:crypto';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';

/** Hashed IP key — never store the raw IP (TECH §11.1). */
export function ipKey(ip: string, salt: string): string {
  const h = createHash('sha256').update(`${ip}${salt}`).digest('hex');
  return `sbx:ip:${h.slice(0, 40)}`;
}

/** Extract the caller IP (x-forwarded-for first hop, x-real-ip fallback). */
export function callerIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  return request.headers.get('x-real-ip') ?? 'unknown';
}

async function hit(key: string, windowSeconds: number, limit: number): Promise<boolean> {
  const db = getAdminClient();
  const { data, error } = await db.rpc('rl_hit', { p_key: key, p_window_seconds: windowSeconds, p_limit: limit });
  if (error) return true; // fail-open: availability over strictness for the demo
  return data === true;
}

/** Sandbox live-run limits for one IP: 5/h AND 20/day. */
export async function sandboxIpAllowed(ip: string): Promise<boolean> {
  const env = serverEnv();
  const key = ipKey(ip, env.IP_HASH_SALT);
  const hourly = await hit(key, 3600, env.SANDBOX_HOURLY_LIMIT);
  if (!hourly) return false;
  return hit(`${key}:d`, 86_400, env.SANDBOX_DAILY_LIMIT);
}

/** Global caps: 500 live runs/day AND 15/min. */
export async function sandboxGlobalAllowed(): Promise<boolean> {
  const env = serverEnv();
  const daily = await hit('sbx:global', 86_400, env.SANDBOX_GLOBAL_DAILY_CAP);
  if (!daily) return false;
  return hit('sbx:global:min', 60, env.SANDBOX_GLOBAL_PER_MIN);
}

/** Cached-sample requests: 60/min per IP. */
export async function sandboxCacheAllowed(ip: string): Promise<boolean> {
  const env = serverEnv();
  return hit(`${ipKey(ip, env.IP_HASH_SALT)}:cache`, 60, 60);
}

/** Public quote accept: `q:{token}` 10/h (TECH §11.4). */
export async function quoteAcceptAllowed(token: string): Promise<boolean> {
  return hit(`q:${token}`, 3600, 10);
}
