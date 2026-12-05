# Setia

> Anda urus show, Setia urus kertas. · You run the show. Setia runs the paperwork.

Setia is a backstage secretary for service SMEs: the owner forwards a client's messy
voice note (BM, English or rojak) and gets back a priced, itemised quote in under a
minute — priced by the owner's own rules in deterministic code, approved with one tap.

**The AI understands; the code calculates.** ILMU transcribes and extracts; every
RM figure comes from a pure, 100%-unit-tested TypeScript engine.

- **Live:** <https://setia-tau.vercel.app> — real Supabase, ILMU and Telegram bot (@SetiaxBOT), deployed from this repo (v1.0.0, CI green).
- **Try it (no login):** [`/cuba`](https://setia-tau.vercel.app/cuba) — sample notes, live brain view, approve → reply + PDF. Nothing you record is stored.
- **Proof from real usage:** [`/bukti`](https://setia-tau.vercel.app/bukti) — live numbers from Team Sound & Light (sandbox runs excluded; zero until real enquiries happen — correct by design).
- **Client page:** every approved quote gets a branded, noindex `/q/{token}` page with an Accept button.
- **TSL team:** one-page BM/EN quick-start — [`docs/tsl-quickstart.md`](docs/tsl-quickstart.md).

## How the 60-second demo works

1. Open **[/cuba](https://setia-tau.vercel.app/cuba)** (no login, live deploy, demo data).
2. Press **Send to Setia** on the *Manglish promoter* sample.
3. Watch the brain view: transcript → spec chips → catalogue matches → priced receipt.
4. Answer the one question (screen size) — totals update to **RM47,900.00**.
5. **Approve** → reply draft + PDF + client page preview.

The `/cuba` sandbox runs on demo fixtures. The owner loop (Telegram or console →
saved job → question → approve → PDF → change order → diff) runs through
`lib/pipeline/service.ts` and `lib/pipeline/approve.ts`.

## Run the live checks (demo workspace only)

```
npx tsx --env-file=.env.local scripts/smoke-loop.ts --user <auth-user-id>
LIVE_USER_ID=<auth-user-id> npx vitest run tests/live   # Telegram wiring, Telegram network faked
```

## Give someone access

```
npx tsx --env-file=.env.local scripts/add-owner.ts owner@example.com team-sound-light
```

Rate card CSV format: copy `templates/ratecard/example-av/` (example figures only).

## Architecture

```mermaid
flowchart LR
  subgraph IN[Input]
    TG[Telegram bot<br/>grammY webhook]
    WEB[Console / New note]
    SBX[/cuba sandbox<br/>no login/]
  end
  subgraph AI[AI layer - ILMU]
    ASR[ASR ilmu-asr-v4.2]
    EXT[LLM extraction<br/>ilmu-mini-v3.3]
    VIS[Vision ilmu-vision-v1.3]
  end
  subgraph CORE[Pipeline - lib/pipeline]
    ING[Ingest + redact]
    Q[Questions]
    DRAFT[Change orders + diff]
  end
  subgraph ENG[lib/engine - PURE TS]
    PRICE[priceQuote<br/>tiers · rules · SST · deposit]
    CAP[capacity + clash]
    DIFF[quote diff]
    MARGIN[margin guardrail]
  end
  subgraph OUT[Outputs]
    REPLY[Reply draft BM/EN<br/>LLM phrasing, code numbers]
    PDF[PDF - react-pdf]
    QPAGE[/q/token page]
    SUBR[Sub-rental draft]
  end
  DB[(Supabase<br/>Postgres + RLS)]
  LOG[(events<br/>append-only audit log)]

  TG & WEB & SBX --> ING
  ING --> ASR & EXT
  VIS --> RATE[Rate card import]
  ING & EXT --> Q & DRAFT
  Q & DRAFT --> PRICE
  PRICE --> CAP & DIFF & MARGIN
  PRICE & CAP & DIFF & MARGIN --> OUT
  ING & Q & DRAFT & OUT --> LOG
  RATE --> DB
  LOG --> DB
```

**The engine is pure**: `lib/engine` imports nothing but `lib/engine/**` and
`lib/domain/**` (enforced by `scripts/check-engine-purity.sh` + ESLint + a
100%-coverage Vitest gate). The LLM never produces a price, total or date —
code computes every RM figure from integer sen.

## Setup

```bash
pnpm install
cp .env.example .env.local    # fill in Supabase + ILMU + Telegram keys
supabase start                # or a provisioned project
pnpm seed                     # demo workspaces + rate cards
pnpm dev
```

Everything except the live AI/DB calls runs with the defaults: the mock
provider replays the sandbox fixtures, so `/cuba` works with zero keys.

## Tests + CI

- **1,028 unit tests** (Vitest): 577 engine golden tests over the PRD stories
  T1–T20 (immutable totals — e.g. T1 RM47,900.00, T5 balance RM62,790.00,
  T12 RM7,833.40, T13 RM8,962.30), AI-layer prompt/validation tests, sandbox
  token + zero-ILMU-call spy tests, bukti source-separation tests, audit
  privacy tests, security greps. 45 RLS tests arm when `SUPABASE_URL` is live.
- **Playwright e2e** (`pnpm test:e2e`): golden path through `/cuba` (T1 →
  approve → PDF), change diff, clash, kenduri totals, `/bukti`.
- **CI** (GitHub Actions): typecheck → tests → engine purity → build →
  gitleaks → lint. Badge: [![CI](https://github.com/Srinivaas-only/Setia/actions/workflows/ci.yml/badge.svg)](https://github.com/Srinivaas-only/Setia/actions/workflows/ci.yml)
- Engine coverage gate: **100%** lines/branches/functions (`pnpm test:coverage`).

## Extraction accuracy (mock fixtures, B33)

| Field | Accuracy |
|---|---|
| show_dates | 100% (4/4) |
| pax | 100% (4/4) |
| venue | 100% (1/1) |
| item_ref | 100% (20/20) |
| quantity | 100% (7/7) |
| intent | 100% (1/1) |

Full table incl. language-mix breakdown: [`docs/eval-results.md`](docs/eval-results.md).
Live ILMU extraction accuracy is re-measured from owner ✓/✗ marks (`/bukti`
extraction_accuracy).

## /bukti — where the numbers come from

Headline numbers count **only** `real_user` events from Team Sound & Light's
workspace (with their consent). Team-recorded re-voices are shown separately
with a disclosure label. `team_test`, `judge_sandbox` and `seed` rows are
never counted — enforced by unit tests (sandbox approvals leave every number
unchanged). No transcripts, no client names.

## Privacy

Audio is deleted right after transcription; transcripts are stored redacted
(IC/phone/bank patterns replaced); Setia never messages clients; the sandbox
stores nothing. Full note: [`/privasi`](app/privasi/page.tsx) · pass report:
[`docs/security-pass.md`](docs/security-pass.md).

## ILMUcode usage proof

This repository was built with ILMUcode (ilmu-glm-5.3):

- every commit ends with the trailer `Built-with: ILMUcode (ilmu-glm-5.3)`
  (81 commits, 80 carry the trailer, `git log --grep='Built-with: ILMUcode' | wc -l`);
- session log: [`docs/ilmucode-log.md`](docs/ilmucode-log.md);
- ILMU is the AI provider (ASR + LLM + vision) in `lib/ai/ilmu.ts`.

## Third-party credits

**Runtime** (all MIT unless noted): [Next.js](https://nextjs.org) 15 ·
[React](https://react.dev) 19 · [zod](https://zod.dev) 4 ·
[@supabase/supabase-js](https://github.com/supabase/supabase-js) +
[@supabase/ssr](https://github.com/supabase/supabase-js) (Supabase, Apache-2.0) ·
[grammy](https://grammy.dev) (Telegram bot framework) ·
[@react-pdf/renderer](https://react-pdf.org) · [openai](https://github.com/openai/openai-node)
(OpenAI-compatible fallback client) · [framer-motion](https://motion.dev) ·
[lucide-react](https://lucide.dev) (ISC) · [inter-font](https://github.com/rsms/inter)
(Inter, SIL OFL 1.1).

**Dev**: [Vitest](https://vitest.dev) + @vitest/coverage-v8 ·
[Playwright](https://playwright.dev) · [TypeScript](https://www.typescriptlang.org) ·
[ESLint](https://eslint.org) + eslint-config-next ·
[Tailwind CSS](https://tailwindcss.com) + shadcn/ui patterns ·
[papaparse](https://www.papaparse.com) (CSV) ·
[eventsource-parser](https://github.com/rexxars/eventsource-parser) (SSE) ·
[tsx](https://github.com/privatenumber/tsx).

**Services**: [ILMU API](https://ilmu.ai) (ASR/LLM/vision) ·
[Supabase](https://supabase.com) (Postgres + RLS, Auth, Storage) ·
[Telegram Bot API](https://core.telegram.org/bots/api) ·
[Vercel](https://vercel.com) (hosting) · [GitHub Actions](https://github.com/features/actions) (CI).

## Honest limitations

- **The TSL rate card is not uploaded yet.** The Team Sound & Light workspace
  exists on the live DB, but until their real rate-card CSVs are imported
  (Console → Rate card → Import), quotes use demo catalogue numbers —
  do not quote real money before the import.
- **Supabase Site URL still points at localhost** (dashboard-only setting).
  The login page passes the prod redirect in the link, but the fallback is
  localhost — set Site URL to `https://setia-tau.vercel.app` in the
  Supabase dashboard to be safe.
- **SST rates are demo values** (equipment 6%, services 8%) with a
  "confirm with your accountant" note — real rates must be verified per
  category (service vs supply) before production use.
- A fallback OpenAI-compatible provider exists in code; it is **not
  configured** in production — ILMU is the only live provider.
- Live integration verified from this environment: Supabase (DB/RLS/auth),
  ILMU (models + chat), Telegram (webhook set, bot responds). The
  full Telegram voice-note E2E (forward → PDF in chat) still needs a human
  with the real bot (B44).
- Judging runs through 14 Dec and possibly Finals. The **keep-warm plan**
  (`.github/workflows/keep-warm.yml`, every 6 h → `/api/health?deep=1`,
  repo variable `APP_URL` set) is live and green; an external uptime
  monitor every 5 min on `/api/health` is still recommended.

## Repo map

```
lib/engine/      pure pricing engine (100% coverage, golden tests)
lib/domain/      Zod schemas (JobSpec, ops, rules)
lib/ai/          ILMU adapter, prompts, mock provider, extraction
lib/pipeline/    run/change/answer flows, SSE events, sandbox tokens
lib/db/          Supabase clients, queries (jobs, bukti, audit)
lib/telegram/    webhook, handlers, callbacks
app/api/         route handlers (sandbox, bukti, q, jobs, telegram…)
app/             pages: /, /cuba, /bukti, /q/[token], /console, /privasi
fixtures/        sandbox samples s1–s7, eval fixtures
supabase/        migrations (RLS), seed
tests/           db (RLS), security, e2e (Playwright)
```

Specs (read-only) live in `docs/specs/` — TECH_SPEC.md is normative.
