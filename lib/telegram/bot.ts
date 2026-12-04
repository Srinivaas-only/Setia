/**
 * lib/telegram/bot.ts — grammY Bot instance (no polling) per TECH §7.1/B41.
 * botInfo is supplied from env to skip getMe on cold starts; handlers live
 * in lib/telegram/handlers.ts (B42). We do NOT use webhookCallback, so
 * grammY's 10 s timeout never applies — the route returns 200 fast and
 * heavy work runs in after().
 */

import { Bot } from 'grammy';
import { serverEnv } from '@/lib/env';

let cached: Bot | null = null;

export function getBot(): Bot | null {
  const env = serverEnv();
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  if (cached) return cached;
  cached = new Bot(env.TELEGRAM_BOT_TOKEN);
  return cached;
}

/** Reset for tests. */
export function resetBot(): void {
  cached = null;
}
