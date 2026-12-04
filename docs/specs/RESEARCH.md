# Setia — Verified Research (checked 4 Dec 2026)

Every fact has a source. Anything marked **UNVERIFIED — confirm in docs** was not confirmed in a primary source.

## 1. ILMU API (YTL AI Labs)

**Connection** ([overview](https://docs.ilmu.ai/docs/getting-started/overview))
- OpenAI-compatible base URL: `https://api.ilmu.ai/v1` (Chat Completions and Responses). Also `https://api.ilmu.ai/anthropic` (Messages) and `https://api.ilmu.ai/gemini`.
- Auth: `Authorization: Bearer sk-...`. One key works for all three protocols.
- Inference runs in Malaysia, and requests are not used for training. The models are trained on BM, Manglish and BM-English code-switching.
- List models: `GET /v1/models` ([models](https://docs.ilmu.ai/docs/models/overview)).

**Models** ([models](https://docs.ilmu.ai/docs/models/overview)). Prices are per 1M tokens.

| Model | Context / max out | Notes | Price in / out |
|---|---|---|---|
| `ilmu-mini-v3.3` | 200K / 128K | function calling, JSON mode, streaming; suggested starter, no plan needed | RM0.20 / RM1.20 |
| `ilmu-v3.1` | 200K / 128K | + reasoning | RM4.00 / RM16.00 |
| `ilmu-glm-5.3`, `ilmu-glm-5.3-flash` | 1M / 128K | coding models (ILMUcode) | RM5.15/16.05; RM0.55/1.85 |
| `ilmu-vision-v1.3` | 128K / 32K | image in, OCR of printed and handwritten text (useful for "photograph your price list") | RM1.60 / RM4.80 |
| `ilmu-asr-v4.2` | — | speech-to-text, EN/BM/Mandarin with code-switching, robust to noise | RM0.0002 per second of audio |

**Structured output and tools** ([migrating](https://docs.ilmu.ai/docs/getting-started/migrating.md), [structured outputs](https://docs.ilmu.ai/docs/api/structured-outputs.md), [tool use](https://docs.ilmu.ai/docs/capabilities/tool-use.md))
- `response_format` supports `json_object` and `json_schema`. `tools` and `tool_choice` (`auto`/`none`/`required`/named) are supported. `reasoning_effort` is supported, and reasoning is on by default and counts as output tokens.
- Caveats from the docs: JSON mode guarantees valid JSON, not your schema, so validate with Zod. The prompt itself must ask for JSON. Some models wrap output in Markdown code fences, so strip them. Use `temperature: 0` for extraction. Avoid `json_object` when `{}` is a valid answer. `ilmu-glm-5.3` supports only `json_object` and only `tool_choice: auto`.
- `seed`, `n` and `logprobs` are undocumented (**UNVERIFIED — confirm in docs**).

**Speech-to-text (ASR exists)** ([STT API](https://docs.ilmu.ai/docs/api/speech-to-text.md), [ASR card](https://docs.ilmu.ai/docs/models/cards/ilmu-asr-v4-2.md))
- `POST https://api.ilmu.ai/v1/audio/transcriptions`, `multipart/form-data`, OpenAI transcription shape. The OpenAI JS SDK works with `baseURL`.
- Fields: `file` (required), `model=ilmu-asr-v4.2` (required), `language` (`en`/`ms`/`zh`, optional), `prompt` (biases spelling of names and jargon), `response_format` (`json` default, `text`, `srt`, `verbose_json`, `vtt`), `temperature`, `stream` (SSE).
- Formats: **flac, m4a, mp3, mp4, mpeg, mpga, ogg, wav, webm**. Telegram OGG/Opus and browser webm are both accepted, so **no conversion is needed**.
- Limits: 70 minutes and a **25 MB body** per request. The docs say to allow up to **120 s** for a response and set the client timeout to about 180 s. `verbose_json` returns one segment and no word timestamps.

**Rate limits and billing** ([rate limits](https://docs.ilmu.ai/docs/platform/rate-limits.md))
- The pay-as-you-go default is **60 RPM per model**, shared across all keys in an organisation. Headers: `x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests`, `x-ratelimit-reset-requests`, plus `Retry-After` on a 429.
- A 429 carries one of two `x-ilmu-error-code` values. `rate_limit.exceeded` means retry later. `billing.token_quota_exhausted` means do not retry. A 402 with `billing.no_allocation` means the PAYG credit is zero. Failed requests are not billed ([overview](https://docs.ilmu.ai/docs/getting-started/overview)).

**ILMUcode** ([welcome](https://docs.ilmu.ai/ilmucode/welcome.md), [install](https://docs.ilmu.ai/ilmucode/install.md), [sign-in and models](https://docs.ilmu.ai/ilmucode/sign-in-and-models.md))
- A desktop "agentic development environment" for macOS and Windows, downloaded from the ILMU Console. You sign in through the browser. It runs `ilmu-glm-5.3` and `-flash`, and supports Skills and MCP. Places are limited and there may be a waitlist.
- Usage appears as "ILMUcode" on https://console.ilmu.ai/dashboard/usage.
- The docs name **no** project instruction file (AGENTS.md or similar) and **no** commit co-author trailer (**UNVERIFIED — confirm in docs**).
- ILMU models also plug into other coding tools:
  - **Claude Code** ([guide](https://docs.ilmu.ai/docs/developer-tools/coding/claude-code.md)): `ANTHROPIC_BASE_URL=https://api.ilmu.ai/anthropic` with no `/v1`, plus `ANTHROPIC_API_KEY=sk-...`. Set `ANTHROPIC_MODEL`, `ANTHROPIC_SMALL_FAST_MODEL=ilmu-mini-v3.3` and `ANTHROPIC_DEFAULT_HAIKU_MODEL=ilmu-mini-v3.3`. This guide needs an active Coding plan. Its example uses `ilmu-glm-5.1`, while the models page lists 5.3, so use whatever `/v1/models` returns.
  - **Cline** ([guide](https://docs.ilmu.ai/docs/developer-tools/coding/cline.md)): provider "OpenAI Compatible", base `https://api.ilmu.ai/v1`, model `ilmu-glm-5.3`. PAYG balance is enough.
  - **OpenCode**: no official page exists. Use any OpenAI-compatible provider config (**UNVERIFIED**).

## 2. Telegram Bot API ([docs](https://core.telegram.org/bots/api))
- `Message.voice` is a Voice object with `file_id`, `duration` and optional `mime_type`/`file_size`. A forwarded message has `Message.forward_origin` (MessageOriginUser, HiddenUser, Chat or Channel).
- Downloading: `getFile(file_id)` returns `file_path`, then fetch `https://api.telegram.org/file/bot<token>/<file_path>`. The link is valid for at least 1 hour. **Bots can download files up to 20 MB.**
- Voice notes are OGG encoded with OPUS (sendVoice accepts .OGG/OPUS, .MP3 or .M4A).
- A WhatsApp voice note shared into Telegram usually arrives as `message.audio` or `message.document` (a `.opus` file), not as `voice`. Handle all three, and rename `.opus` to `.ogg` before ASR (**UNVERIFIED — test on day 1**).
- Sending files: multipart uploads up to 50 MB (10 MB for photos). With `sendDocument`, sending by URL works only for .PDF and .ZIP. Sending a PDF buffer via grammY `InputFile` is safest.
- Inline keyboards: `callback_data` is **1–64 bytes**, so use short IDs such as `ap:<quoteVersionId>`. After a button tap, clients show a progress bar until you call `answerCallbackQuery`.
- Webhook security: `setWebhook` with `secret_token` (1–256 characters of `A-Za-z0-9_-`). Telegram then sends `X-Telegram-Bot-Api-Secret-Token`.
- **grammY** ([webhook API](https://www.mintlify.com/grammyjs/grammY/api/webhook), [Vercel guide](https://grammy.dev/hosting/vercel), [deployment types](https://grammy.dev/guide/deployment-types)):
  - Adapters include `std/http` (Web Request/Response, which suits a Next.js App Router `route.ts`). The Vercel guide uses `https` for Node.
  - Options: `secretToken`, `timeoutMilliseconds` (default 10 000), `onTimeout` (`throw`/`return`).
  - If the webhook doesn't answer in time, Telegram **resends** the update. grammY advises keeping middleware fast and moving long work to a queue.

## 3. Audio and Vercel limits
- **No conversion is needed.** ILMU accepts ogg and webm ([ASR card](https://docs.ilmu.ai/docs/models/cards/ilmu-asr-v4-2.md)), so skip ffmpeg.
  - If ffmpeg is ever needed: the `ffmpeg-static` npm package is 48 kB but downloads an ffmpeg 6.0 binary in postinstall ([npm](https://www.npmjs.com/package/ffmpeg-static)). Functions must stay under **250 MB** uncompressed ([Vercel](https://vercel.com/docs/functions/limitations)).
- Browser recording: choose the format at runtime with `MediaRecorder.isTypeSupported` (`audio/webm;codecs=opus` → `audio/webm` → `audio/mp4`) ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static)). ILMU accepts webm, mp4 and m4a.
- **Vercel limits** ([limits](https://vercel.com/docs/functions/limitations)):
  - Request and response bodies: **4.5 MB**. A 20 MiB beta exists, but it needs the Pro plan's 4 GB memory.
  - Max duration with Fluid compute: **Hobby 300 s** (default and maximum); Pro 300 s default, 800 s maximum.
  - Memory: 2 GB on Hobby.
- Next.js `after()` (stable since 15.1) runs work after the response is sent, using Vercel `waitUntil`. It is best-effort, is not retried, and is capped by `maxDuration` ([Next docs](https://nextjs.org/docs/app/api-reference/functions/after)).

## 4. Supabase
- Free plan ([pricing](https://supabase.com/pricing)): 500 MB database, 1 GB storage, 50 MB maximum file upload, 5 GB egress, 50k MAU, 2 active projects. **Projects pause after 1 week of inactivity**, so keep the demo warm through judging.
- RLS ([guide](https://supabase.com/docs/guides/database/postgres/row-level-security)):
  - Wrap the user ID as `(select auth.uid())` so it is evaluated once per statement.
  - Always add `to authenticated`.
  - Index the policy columns.
  - Put the membership lookup in a `security definer` function in a `private` schema with `set search_path = ''`. This avoids recursive policies.
  - `service_role` bypasses RLS.
- Keys ([API keys](https://supabase.com/docs/guides/api/api-keys)):
  - New-style keys: `sb_publishable_...` (client side, RLS applies) and `sb_secret_...` (server only, bypasses RLS).
  - The legacy `anon` and `service_role` keys are being deprecated in early 2027.
  - Recommended env vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
- Storage: `createSignedUrl(path, expiresInSeconds, { download?: true | filename })` ([ref](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl)). `createSignedUploadUrl` exists for direct browser uploads that bypass Vercel's 4.5 MB limit (parameters **UNVERIFIED — confirm in docs**).

## 5. @react-pdf/renderer on Vercel
- Supports React 19 from v4.1.0, and Next.js App Router from 14.1.1 (earlier versions crash with `ba.Component is not a constructor`). It is tested on Node 18/20/21 ([compatibility](https://react-pdf.org/compatibility)).
- `@react-pdf/renderer` is on Next 15's **default `serverExternalPackages` list**, so it is not bundled and needs no config ([Next docs](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverExternalPackages)). Render it in a Node-runtime route handler, not Edge.
- Fonts ([fonts](https://react-pdf.org/fonts)):
  - Only **TTF and WOFF** are supported; WOFF2 is not listed. Variable fonts don't work properly, so register static weights.
  - `src` can be a URL, a Buffer, or an absolute path on Node.
  - Built-in fonts: Helvetica, Times-Roman, Courier.
  - `Font.registerHyphenationCallback(w => [w])` turns hyphenation off, which avoids broken BM words.
- Keep PDFs under the 4.5 MB response limit, or upload them to Storage and return a signed URL.

## 6. Malaysia SST (service tax)
- **General taxable services: 8%.** Food and beverage, telecoms, parking and logistics stay at **6%** ([PwC Tax Booklet](https://pwc.com/my/en/publications/mtb/service-tax.html)).
- **Rental or leasing of tangible assets** became taxable on **1 July 2025** at 8%, with exclusions for housing, reading materials, assets outside Malaysia and financial leases ([Grant Thornton](https://www.grantthornton.com.my/globalassets/1.-member-firms/malaysia/publications/tax-2025/taxalert---service-tax-scope.pdf)).
  - **From 1 Jan 2026 the rate is 6%**, under the Service Tax (Rate of Tax) (Amendment) Order 2026 ([KPMG](https://kpmg.com/my/en/insights/2026/03/6-percent-service-tax-rate-for-rental-or-leasing-services.html), [PwC](https://pwc.com/my/en/publications/mtb/service-tax.html)).
  - The threshold is reported two ways. PwC gives a **RM1,000,000** registration threshold. BDO says the MSME exemption threshold rose from RM1m to **RM1.5m** ([BDO](https://www.bdo.my/en-gb/insights/tax/sales-and-service-tax-sst/sales-tax-and-service-tax-sst-jan-2026), [The Star](https://www.thestar.com.my/business/business-news/2026/01/05/service-tax-on-rentals-for-msmes-reduced-to-6)). **UNVERIFIED — confirm with the RMCD guide.**
- **F&B / catering: 6%**, with a RM1.5m threshold ([PwC](https://pwc.com/my/en/publications/mtb/service-tax.html)). Whether off-premise catering falls under F&B is **UNVERIFIED — confirm in docs**.
- **AV jobs are mixed.** Equipment rental would be 6% from 2026, but crew, labour and technical services may fall under other taxable groups at 8%, or may not be taxable at all. B2B exemptions also exist. **UNVERIFIED — TSL's accountant must confirm.** Many SMEs fall under the threshold and charge **no SST**.

## Implications for the build
- **Env vars:**
  - `ILMU_API_KEY`, `ILMU_BASE_URL=https://api.ilmu.ai/v1`, `ILMU_LLM_MODEL=ilmu-mini-v3.3`, `ILMU_ASR_MODEL=ilmu-asr-v4.2`, `ILMU_VISION_MODEL=ilmu-vision-v1.3`
  - `AI_PROVIDER` / `ASR_PROVIDER` = `ilmu|openai_compat|mock`, plus `FALLBACK_*` for the fallback provider
  - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME`
  - (The full, authoritative list is TECH_SPEC §11.8.)
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
  - `NEXT_PUBLIC_APP_URL`
- **ILMU client:** use the `openai` npm SDK with `baseURL` for both chat and transcription. One provider interface covers both ILMU and the fallback; since the transcription shape is the same, only the env vars change.
- **Extraction:** `response_format: {type:"json_schema"}` (fall back to `json_object` plus the schema in the prompt), with `temperature: 0`, a low `reasoning_effort`, fence-stripping, Zod validation, and one retry on a parse failure.
- **ASR:**
  - Send the Telegram OGG as-is, with the filename `voice.ogg`, `language` omitted (code-switching), and `prompt` set to the workspace's gear names and slang (e.g. "P4.8, moving head, lapel, MITEC, pax").
  - Set the client timeout to 180 s and the route's `maxDuration` to 300.
- **Fallback if ILMU ASR fails:** keep it env-swappable to any OpenAI-compatible `/audio/transcriptions` endpoint. Also cache transcripts for the sandbox sample notes so the demo works with ASR down.
- **Telegram webhook (`app/api/telegram/webhook/route.ts`, Node runtime):**
  - Verify the secret header, dedupe on `update_id` in the DB, ack fast, and do ASR, LLM and PDF work in `after()`. Reply with `bot.api.sendMessage`.
  - Do **not** await a 30–120 s ASR call inside `webhookCallback` (10 s default), or Telegram will resend the update.
  - Reject audio over 20 MB with a polite message.
- **Approve buttons:** `callback_data` such as `ap:<quoteVersionId>` or `qa:<questionId>:<optionId>` (exact formats in TECH_SPEC §7.1), kept to 64 bytes or less. Always call `answerCallbackQuery`.
- **Web recording (/cuba):** record webm/Opus (or mp4 on Safari) at 30–60 s or less, which is well under 4.5 MB. For bigger uploads, use a Supabase signed upload URL and then have the server fetch the file.
- **Rate limits:** 60 RPM per model. Sandbox limits per IP plus cached sample results, and handle 429/402 by `x-ilmu-error-code`.
- **PDF:** Node runtime, register static TTF fonts (e.g. Inter) from `public/` or a Buffer, and disable hyphenation. Store the PDF in Storage and serve it via a signed URL.
- **Supabase:**
  - Tables `workspaces` and `memberships(workspace_id, user_id, role)`, and a `private.my_workspace_ids()` security-definer function.
  - On every table: `workspace_id in (select private.my_workspace_ids())`, `to authenticated`, and an index on `workspace_id`.
  - Sandbox and Telegram writes run server-side with the secret key, scoped explicitly by `workspace_id`.
  - Free projects pause after 7 idle days, so ping the database daily during judging.
- **Tax config per workspace:** `sst_registered` plus a rate per line category in basis points (TECH_SPEC §5.1 `rate_bps_by_category`, e.g. `{ equipment: 600, crew: 800, transport: 800 }`), with the line-item category deciding the rate.
  - Demo AV Co: rental 6%, labour 8% (flag as configurable).
  - Demo Dapur: F&B 6%.
  - TSL: ask on Day 1 whether they are SST-registered and which rates their accountant uses.
- **ILMUcode proof in the repo:**
  - A README section with screenshots of ILMUcode sessions and the Console Usage page, which shows "ILMUcode".
  - `docs/ilmucode-log.md` with prompts and tasks.
  - A commit trailer convention of your own, such as `Built-with: ILMUcode (ilmu-glm-5.3)`. ILMUcode defines no official trailer.
  - If a teammate uses Claude Code or Cline pointed at ILMU, document that config, without keys.
