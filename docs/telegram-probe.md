# Telegram probe (B34) — results

Run 2026-12-05 with the real `TELEGRAM_BOT_TOKEN` (token in `.env.local`,
never in the repo).

## Verified (automated part)

| Check | Result | Detail |
|---|---|---|
| getMe | ok | bot **@SetiaxBOT** (id redacted in docs — it matches the bank-run PII pattern), can_join_groups, no inline queries needed |
| getWebhookInfo | ok | no webhook URL set yet — expected: run `pnpm tsx scripts/set-telegram-webhook.ts` after the app is deployed |
| getUpdates polling | ok | endpoint reachable; 0 pending updates (nothing forwarded yet) |

Note: one transient `ECONNRESET` on a long-poll from this machine's
network; immediate retries succeed — consistent with the retry policy
already built into the bot layer.

## Pending (needs a human + 2 forwards)

The message-shape probe (`npx tsx scripts/tg-probe.ts`) polls getUpdates
and classifies what arrives. **Forward to @SetiaxBOT:**

1. a Telegram-native voice note (hold-to-record), and
2. a WhatsApp voice note shared into the chat (usually arrives as
   `document` with an `.opus` file, or `audio`).

Then paste the printed table here. The handlers already accept all three
shapes (`voice` / `audio` / audio-`document`, §7.1) — this probe confirms
which one the real WhatsApp forward produces so we know the path is live.

*(No audio committed; raw files never downloaded by the probe.)*
