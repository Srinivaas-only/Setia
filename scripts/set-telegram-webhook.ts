/**
 * scripts/set-telegram-webhook.ts — B43. Sets the Telegram webhook with a
 * secret_token (HUMAN-RUN with the real bot token).
 *
 *   TELEGRAM_BOT_TOKEN=… NEXT_PUBLIC_APP_URL=https://… npx tsx scripts/set-telegram-webhook.ts
 *
 * The secret (1–256 chars of A-Za-z0-9_-) is generated here and must be set
 * as TELEGRAM_WEBHOOK_SECRET in the deployment env. No secrets are printed
 * in full (prefix only).
 */

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN is not set. Human-run script (B43); see handoff NEEDS USER.');
  process.exit(1);
}

function randomSecret(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => alphabet[b % 64]).join('');
}

async function main(): Promise<void> {
  const secret = randomSecret();
  const url = `${APP_URL}/api/telegram/webhook`;
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, secret_token: secret, drop_pending_updates: false }),
  });
  const body = (await res.json()) as { ok: boolean; description?: string };
  if (!body.ok) {
    console.error(`setWebhook FAILED: ${body.description ?? res.status}`);
    process.exit(1);
  }
  console.info(`Webhook set: ${url}`);
  console.info(`Set TELEGRAM_WEBHOOK_SECRET=${secret.slice(0, 4)}…(${secret.length} chars) in your deployment env.`);
  // verify
  const info = await fetch(`https://api.telegram.org/bot${TOKEN}/getWebhookInfo`).then((r) => r.json() as Promise<{ result?: { url?: string; pending_update_count?: number } }>);
  console.info(`Verified: url=${info.result?.url}, pending=${info.result?.pending_update_count}`);
}

main().catch((err: unknown) => {
  console.error('[set-telegram-webhook] FAILED:', err);
  process.exit(1);
});

export {};
