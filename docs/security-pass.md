# Security pass (B73, TECH §11; PRD §6.5/6.6; NFR-13)

Run 5 Dec 2026 (session 6). Automated checks live in
`tests/security/security-pass.test.ts` (16 tests, in CI with the suite).
CI also runs its own gitleaks step on every push.

## Findings and status

| Check | Status | Notes |
|---|---|---|
| Secrets greps (`sb_secret_`, `sk-`, bot tokens, private keys, AWS keys, long assigned tokens) | ✅ PASS | no hits in the working tree; secrets all read from `lib/env.ts` |
| PII greps over fixtures/docs/templates/supabase (IC, MY mobile, bank runs, real emails) | ✅ PASS | demo data only; transcripts contain no names/phones |
| FR-14 send targets | ✅ PASS (source audit) | telegram sends only to the requesting chat / ids resolved via `telegram_links`; no hardcoded chat ids; clients are never messaged |
| Callback data ≤ 64 B | ✅ PASS | runtime guard throws > 64 B (`lib/telegram/callbacks.ts`); worst case `qa:{uuid}:{optionId}` ≈ 52 B |
| CSP + headers (§11.1) | ✅ PASS with one documented deviation | `script-src 'self' 'unsafe-inline' 'unsafe-eval'` + `style-src 'self' 'unsafe-inline'` added: Next.js hydration data is inline and spec §11.1 leaves `script-src` unset, which fell back to `default-src 'self'` and broke every interactive page (found by the B64 e2e run). `frame-ancestors 'none'`, Referrer-Policy, Permissions-Policy, nosniff all per spec. |
| `lib/db/admin` import isolation | ✅ PASS (source audit) | never imported from `components/**` or `'use client'` files; server components + route handlers only, after auth. Note: the documented eslint rule for this boundary is in eslint.config.mjs's header comment only (user-owned file, hook-blocked); the source-audit test is the enforcement backstop. |
| Magic bytes (audio/image uploads) | ✅ already covered | `detectAudioMime` (lib/api/envelope) used by ingest + telegram handlers; tests in lib/telegram. |
| RLS cross-tenant isolation | ✅ suite green | 45 armed-skip tests run when SUPABASE_URL is live (CI/`supabase start`) |
| Full-history gitleaks | ✅ CI green | runs in the GitHub Actions workflow on every push (all 70 commits) |
| Audio bucket empty after runs | ⚠ NEEDS USER (live) | requires the provisioned Supabase: run a note, then check `audio-temp` bucket empty. Deletion is enforced in code (`after()` purge + cron) and unit-tested. |

## Privacy page

`/privasi` (static, noindex) — what is stored, what is never stored,
deletion paths. Linked from the landing Privacy section.
