/**
 * lib/telegram/bot.ts — grammY Bot instance (no polling) per TECH §7.1/B41.
 * Only `bot.api` is used (no getMe / init needed on cold starts); updates are
 * routed by lib/telegram/runtime.ts. The webhook returns 200 fast and heavy
 * work runs in after().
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
