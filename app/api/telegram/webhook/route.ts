/**
 * POST /api/telegram/webhook — TECH §7.1, B41.
 * Order (all before the response, target < 1 s):
 *  1. constant-time secret check (401, no body read);
 *  2. insert-on-conflict de-dupe (telegram_updates) — no row = resend →
 *     200 immediately, do nothing;
 *  3. bot.handleUpdate (fast work only: DB lookups, getFile, ack, rows);
 *     heavy work registered via after();
 *  4. always 200 (Telegram retries otherwise).
 * maxDuration 300.
 */

import { serverEnv } from '@/lib/env';
import { secretMatches, claimUpdateId } from '@/lib/telegram/verify';
import { getBot } from '@/lib/telegram/bot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: Request): Promise<Response> {
  // 1. constant-time secret check — before reading the body
  const env = serverEnv();
  const secretHeader = request.headers.get('x-telegram-bot-api-secret-token');
  if (!env.TELEGRAM_WEBHOOK_SECRET || !secretMatches(secretHeader, env.TELEGRAM_WEBHOOK_SECRET)) {
    return new Response('Unauthorized', { status: 401 });
  }

  try {
    const update = (await request.json()) as { update_id: number };
    if (typeof update.update_id !== 'number') {
      return new Response(null, { status: 200 });
    }

    // 2. de-dupe
    const isNew = await claimUpdateId(update.update_id);
    if (!isNew) {
      return new Response(null, { status: 200 }); // Telegram resend: do nothing
    }

    // 3. handleUpdate — handlers do fast work and register heavy work
    //    with after() (B42/B43 wire the handlers).
    const bot = getBot();
    if (bot) {
      await bot.handleUpdate(update as never);
    }

    // 4. always 200
    return new Response(null, { status: 200 });
  } catch (err) {
    // handler errors are logged and still 200 (Telegram retries otherwise)
    console.error(JSON.stringify({ level: 'error', msg: 'telegram_webhook_error', detail: (err as Error).message }));
    return new Response(null, { status: 200 });
  }
}
