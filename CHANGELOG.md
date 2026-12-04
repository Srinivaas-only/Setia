# Changelog

## v1.0.0-rc1 — 2026-12-05

First release candidate. Built 4–5 Dec 2026 for the Setia hackathon
(voice-note → priced quote for Malaysian service SMEs).

### Engine (pure, deterministic, 100% coverage)

- Integer-sen money, bps percentages, tiered per-pax/per-quantity pricing,
  companions, rehearsal & multi-day rules, SST per category, deposit,
  minimum, surcharges, margin guardrail with uncharged-OT warnings.
- Golden test suite over PRD stories T1–T20 (immutable totals).
- Quote diff with totals reconciliation; deterministic ambiguity detection
  (MISSING_SIZE / MISSING_PAX / ITEM_AMBIGUOUS …) with candidate ops.

### AI layer (ILMU)

- Provider interface + ILMU adapter (ASR/LLM/vision) with retry policy,
  50-RPM bucket and OpenAI-compatible fallback.
- Prompts §6.4–6.8 verbatim; completeJSON with Zod repair; alias prematch;
  PII redaction before storage; BM/EN language spans.
- Rate-card import: deterministic CSV (papaparse + header aliases) and
  photo import via ILMU vision (every row needs_review).

### Pipeline + API

- New-job run with SSE events (§9.2 order), change orders, question
  answers, approvals (idempotent), payments, sub-rental drafts, branded
  PDF (react-pdf), public client quote page /q/[token] with accept.
- Telegram: verified de-duplicated webhook, three audio shapes, fast ack +
  `after()` heavy work, approve/answer/sub-rental callbacks, linking codes.
- Hard deletes for jobs and workspaces (FR-35) with Storage cleanup.

### Public demo (no login)

- `/cuba` sandbox: samples (zero ILMU calls — spy-tested), custom notes
  (live ILMU, memory-only audio), live brain view animation, one-question
  flow, approve → reply + PDF + client-page preview; HMAC state tokens,
  IP/global rate limits, judge_sandbox events only.
- `/bukti`: real-usage stats from TSL (real_user headline, re-voiced
  disclosed, team/sandbox/seed excluded — unit-proven).
- Landing page, privacy note `/privasi`.

### Console (owner)

- Magic-link auth, inbox with realtime, job detail (quote/brain/diff/
  audit/gear tabs), rate-card + rules editor, CSV/photo import review,
  inventory calendar, settings, margin card, field-level accuracy marks.
- Audit trail with filters, masked actors, CSV export (no transcripts).

### Quality

- 1,028 unit tests + engine purity script + 100% engine coverage gate;
  Playwright e2e golden path (found and fixed: CSP hydration breakage,
  sandbox ops stripping, transcript-wide confidence demotion);
  security pass (secrets/PII greps, FR-14 audit, headers) in CI;
  gitleaks on every push; keep-warm workflow for the judging window.

### Known limitations

- No live Supabase/Telegram/ILMU backend runs yet from this environment
  (provisioning is human); SST rates are demo values pending accountant
  confirmation; keep-warm needs `APP_URL` after first deploy.
