# Setia — Technical Specification (build-ready)

> **Audience:** the AI coding agent (ILMUcode) and the student team building Setia from 4–8 Dec 2026.
> **Status:** v1.1, 4 Dec 2026 — reconciled with `RESEARCH.md` (verified ILMU API, per-category SST, Telegram audio/document intake, `after()`, Supabase `sb_publishable_`/`sb_secret_` keys, keep-warm). The stack in `STACK.md` is fixed; this document never changes it. Task-by-task execution order lives in `BUILD_PLAN.md`.
> **Golden rule:** *The AI understands; the code calculates.* No LLM output is ever used as a price, a total, a date range check or a diff. Every RM figure comes from `lib/engine/` and is unit-tested.
> **All prices, quantities and rates in this document are DEMO VALUES** unless they are later replaced with Team Sound & Light's (TSL) real rate card.

Conventions used throughout:
- Money is **integer sen** (`bigint` in Postgres, `number` in TS; all values stay far below `Number.MAX_SAFE_INTEGER`). `RM45,000.00` = `4500000`.
- Percentages are **basis points** (bps): 8% = `800`, 50% = `5000`.
- Dates are ISO `YYYY-MM-DD` strings in `Asia/Kuala_Lumpur`; date ranges are **inclusive** on both ends.
- "MUST" = required for the golden path. "SHOULD" = ship if time allows.
- File paths are relative to the repo root `setia/`.

---

## 1. Architecture overview

Setia is a single Next.js 15 app on Vercel with Supabase (Postgres + RLS, Auth, Storage). Two input channels (Telegram bot, web) feed one **pipeline**:

1. **Ingest** — receive audio or text, store temp audio (never for sandbox), create `inbound_messages` + `pipeline_runs` rows.
2. **ASR** — `AIProvider.transcribe()` (ILMU speech; fallback via env). Audio is deleted right after. Transcript is PII-redacted before it is persisted.
3. **Extraction LLM** — `AIProvider.complete()` with the workspace catalogue → a Zod-validated `JobSpec` (new job) or `ChangeOps` (change request).
4. **Resolve + ask** — deterministic code finds ambiguities (missing date, pax, LED size, low-confidence item). If any blocks pricing, the LLM phrases **one** question with 2–4 options produced by code.
5. **Engine** (pure TS, no AI) — price, tax, deposit, balance, capacity/clash, margin, diff.
6. **Draft** — immutable `quote_versions` row (vN) with JSON snapshot.
7. **Approval** — owner taps Approve (Telegram inline button or web). Creates `approvals` row.
8. **Outputs** — reply draft (LLM, owner's tone, numbers injected by code via placeholders), PDF (`@react-pdf/renderer`), public branded quote link `/q/[token]`, optional sub-rental request draft.
9. **Event log** — every step appends to `events` (append-only) with `source = real_user | real_revoiced | team_test | judge_sandbox | seed`. `/bukti` reads only `real_user` (headline) and `real_revoiced` (disclosed separately) rows from the TSL workspace.

Pipeline progress is emitted as typed events; the web streams them via **SSE** to the brain view; Telegram gets a final summary message.

```mermaid
flowchart LR
  subgraph Channels
    TG[Telegram bot<br/>grammY webhook]
    WEB[Owner console<br/>/console]
    SBX[Cuba Setia sandbox<br/>/cuba - no login]
  end

  TG -->|voice / text / callback| WH[/api/telegram/webhook/]
  WEB -->|audio / text| ING[/api/ingest/]
  SBX -->|sample / audio / text| SAPI[/api/sandbox/run<br/>rate-limited, stateless/]

  WH --> PIPE
  ING --> PIPE
  SAPI --> PIPE

  subgraph PIPE[lib/pipeline/run.ts]
    direction TB
    IN[Ingest<br/>temp audio in Storage] --> ASR[ASR<br/>AIProvider.transcribe]
    ASR --> DEL[Delete audio<br/>+ PII redaction]
    DEL --> EXT[Extraction LLM<br/>JobSpec or ChangeOps<br/>Zod-validated]
    EXT --> RES[Resolve aliases<br/>find ambiguities]
    RES -->|blocking ambiguity| Q[Question LLM<br/>1 question, 2-4 options]
    RES --> ENG[Engine - pure TS<br/>price, SST, deposit, balance,<br/>capacity, margin, diff]
    Q -.owner answers.-> ENG
    ENG --> DRAFT[quote_versions vN<br/>immutable snapshot]
  end

  DRAFT --> APP{Owner approval<br/>one tap}
  APP --> OUT[Outputs:<br/>reply draft BM/EN,<br/>PDF, /q/token page,<br/>sub-rental draft]
  PIPE -. SSE stage events .-> BRAIN[Brain view<br/>Framer Motion]
  IN & ASR & EXT & Q & DRAFT & APP & OUT --> LOG[(events<br/>append-only audit log<br/>source = real_user / real_revoiced / team_test / judge_sandbox / seed)]
  LOG --> BUKTI[/bukti<br/>real_user + disclosed real_revoiced/]
```

**Runtime notes**
- All route handlers use the Node.js runtime (`export const runtime = 'nodejs'`). `maxDuration = 60` by default; **`maxDuration = 300`** (the Vercel Hobby maximum with Fluid compute) on every route that can run ASR **or any LLM call** (LLM timeout 60 s × up to 3 attempts, §6.1): `/api/telegram/webhook`, `/api/runs/[runId]/stream`, `/api/jobs/[id]/change`, `/api/jobs/[id]/answer`, `/api/jobs/[id]/approve`, `/api/sandbox/run`, `/api/sandbox/answer`, `/api/sandbox/approve`, `/api/workspaces/[id]/ratecard/import`. ILMU ASR can take up to ~120 s, so the ASR client timeout is 180 s (§6.1).
- Telegram webhook verifies the secret header, de-dupes `update_id`, acks within 1 s and runs the pipeline in Next.js **`after()`** (`import { after } from 'next/server'`, stable since 15.1; uses Vercel `waitUntil` underneath, best-effort, not retried, capped by `maxDuration`). Never `await` ASR inside the webhook response path, or Telegram resends the update.
- Web owner ingest: `POST /api/ingest` creates the run; `GET /api/runs/:id/stream` **executes** the run (if `queued`) and streams events; if the run is already `running`/`done` it tails `pipeline_run_events` from the DB (poll 300 ms) so reconnects and the Telegram-started runs can be replayed.
- Sandbox: `POST /api/sandbox/run` returns `text/event-stream` directly from the same request (client uses `fetch` + `eventsource-parser`). No DB rows except counter `events` with `source='judge_sandbox'`.

---

## 2. Repository structure

```
setia/
├─ app/
│  ├─ layout.tsx                         # fonts, Toaster, theme
│  ├─ page.tsx                           # landing page
│  ├─ cuba/page.tsx                      # public sandbox (client component shell)
│  ├─ bukti/page.tsx                     # public real-usage stats (ISR 60 s)
│  ├─ q/[token]/page.tsx                 # public branded quote page (noindex); token 'demo-preview' + ?s= renders a sandbox state token
│  ├─ privasi/page.tsx                   # privacy note (what is stored, deletion)
│  ├─ dev/brain/page.tsx                 # dev-only replay of the s1 event log (B48)
│  ├─ login/page.tsx                     # magic-link form
│  ├─ auth/callback/route.ts             # Supabase auth code exchange
│  ├─ console/
│  │  ├─ layout.tsx                      # auth guard, workspace switcher, nav
│  │  ├─ page.tsx                        # inbox
│  │  ├─ jobs/[id]/page.tsx              # job detail (brain, receipt, rail)
│  │  ├─ jobs/[id]/diff/page.tsx         # ?from=<versionId>&to=<versionId>
│  │  ├─ audit/page.tsx                  # workspace audit trail
│  │  ├─ ratecard/page.tsx               # rate card + rules editor
│  │  ├─ ratecard/import/[importId]/page.tsx  # review imported items
│  │  ├─ inventory/page.tsx              # inventory + bookings calendar
│  │  └─ settings/page.tsx               # brand, tone, Telegram link, members
│  └─ api/
│     ├─ telegram/webhook/route.ts
│     ├─ ingest/route.ts
│     ├─ runs/[runId]/stream/route.ts
│     ├─ jobs/[id]/route.ts              # DELETE: hard-delete one job (FR-35)
│     ├─ jobs/[id]/approve/route.ts
│     ├─ jobs/[id]/answer/route.ts
│     ├─ jobs/[id]/change/route.ts
│     ├─ jobs/[id]/ops/route.ts          # manual ops from console edits
│     ├─ jobs/[id]/payments/route.ts
│     ├─ jobs/[id]/feedback/route.ts     # field-level accuracy marks
│     ├─ jobs/[id]/subrental/route.ts    # sub-rental request draft
│     ├─ quotes/[id]/pdf/route.ts
│     ├─ q/[token]/accept/route.ts
│     ├─ sandbox/session/route.ts
│     ├─ sandbox/run/route.ts
│     ├─ sandbox/answer/route.ts
│     ├─ sandbox/approve/route.ts
│     ├─ bukti/stats/route.ts
│     ├─ workspaces/[id]/route.ts        # DELETE: hard-delete the whole workspace (FR-35, owner only)
│     ├─ workspaces/[id]/ratecard/import/route.ts
│     ├─ workspaces/[id]/ratecard/import/[importId]/route.ts         # GET proposal
│     ├─ workspaces/[id]/ratecard/import/[importId]/confirm/route.ts
│     ├─ workspaces/[id]/telegram-code/route.ts
│     ├─ health/route.ts                 # also the keep-warm target (touches the DB)
│     └─ cron/daily/route.ts             # purge (audio, imports, rate_limits, telegram_updates) + keep-warm
├─ lib/
│  ├─ engine/                            # PURE TS. No imports from ai/, db/, next/.
│  │  ├─ index.ts                        # public API re-exports
│  │  ├─ types.ts                        # Catalogue, RuleSet, QuoteResult, ...
│  │  ├─ money.ts                        # applyBps, roundHalfUp, formatRM, formatBps
│  │  ├─ dates.ts                        # addDays, eachDay, isWeekday, rangeOverlap
│  │  ├─ tiers.ts                        # selectTier
│  │  ├─ companions.ts                   # expandCompanions
│  │  ├─ pricing.ts                      # priceQuote (orchestrates all steps)
│  │  ├─ rules.ts                        # rehearsal, multi-day, surcharge, minimum, tax, deposit
│  │  ├─ explain.ts                      # "why this price" strings (EN + BM)
│  │  ├─ capacity.ts                     # checkCapacity
│  │  ├─ diff.ts                         # diffQuotes
│  │  ├─ margin.ts                       # evaluateMargin
│  │  ├─ apply-ops.ts                    # applyOps(spec, ops)
│  │  ├─ ambiguities.ts                  # findAmbiguities (deterministic)
│  │  └─ __tests__/
│  │     ├─ fixtures/demo-av.ts          # catalogue + rules + inventory + bookings (mirrors seed)
│  │     ├─ fixtures/demo-dapur.ts
│  │     ├─ money.test.ts  tiers.test.ts  pricing.test.ts  rehearsal.test.ts
│  │     ├─ capacity.test.ts  diff.test.ts  margin.test.ts  apply-ops.test.ts  ambiguities.test.ts
│  │     └─ golden.test.ts               # the PRD stories end-to-end (T1–T20)
│  ├─ domain/
│  │  ├─ jobspec.ts                      # Zod: JobSpec, LineRequest; type Prematch (shared by lib/ai and lib/engine)
│  │  ├─ ops.ts                          # Zod: ChangeOp union
│  │  ├─ vertical-config.ts              # Zod: VerticalConfig (workspace.config)
│  │  ├─ rules-params.ts                 # Zod per rule kind
│  │  └─ events.ts                       # event type names + payload Zod
│  ├─ ai/
│  │  ├─ provider.ts                     # AIProvider interface + getProvider()
│  │  ├─ ilmu.ts                         # ILMU adapter
│  │  ├─ openai-compat.ts                # fallback adapter (any OpenAI-compatible API)
│  │  ├─ mock.ts                         # fixture-backed provider (tests, CI, sandbox cache)
│  │  ├─ json.ts                         # completeJSON(): parse + Zod + repair retry
│  │  ├─ catalogue.ts                    # renderCatalogue(), alias normaliser, prematch()
│  │  ├─ extract.ts  change.ts  question.ts  reply.ts  ratecard-import.ts
│  │  ├─ lang-words.ts                   # BM wordlist + affix rules, languageSpans() (§6.9)
│  │  └─ prompts/
│  │     ├─ extract.ts  change.ts  question.ts  reply.ts  ratecard-import.ts
│  ├─ pipeline/
│  │  ├─ run.ts                          # runPipeline(runId, emit)
│  │  ├─ stages.ts                       # stage functions (ingest, asr, extract, ...)
│  │  ├─ emitter.ts                      # PipelineEvent types; DB-backed + SSE emitters
│  │  ├─ change.ts                       # change flow: prompt (b) → applyOps → version + diff
│  │  ├─ answer.ts                       # question answers → re-price → next question or version
│  │  └─ sandbox.ts                      # stateless sandbox variant + state token
│  ├─ db/
│  │  ├─ server.ts                       # createServerClient (cookies, RLS)
│  │  ├─ admin.ts                        # secret-key client (SUPABASE_SECRET_KEY = sb_secret_…, bypasses RLS; server only)
│  │  ├─ auth.ts                         # requireUser(), assertMember(ws, roles)
│  │  ├─ load-workspace.ts               # loads Catalogue/RuleSet/Inventory for engine
│  │  └─ queries/{jobs,quotes,events,bookings,bukti}.ts
│  ├─ telegram/
│  │  ├─ bot.ts                          # grammY Bot instance (no polling)
│  │  ├─ handlers.ts                     # voice, audio, text, commands, callbacks
│  │  └─ format.ts                       # message + inline keyboard builders
│  ├─ pdf/
│  │  ├─ QuoteDocument.tsx               # @react-pdf/renderer document
│  │  └─ render.ts                       # renderQuotePdf(): Buffer
│  ├─ privacy/redact.ts                  # PII regexes
│  ├─ i18n/{en,ms}.ts                    # all UI strings (§8)
│  ├─ brain/queue.ts                     # client-side pacing queue for the brain view (§9.1)
│  ├─ ratelimit.ts                       # rl_hit RPC wrapper
│  ├─ sse.ts                             # sseResponse(), event encoder
│  ├─ log.ts                             # JSON logger with run_id
│  └─ env.ts                             # Zod-validated process.env
├─ components/
│  ├─ brain/{BrainView,Waveform,TranscriptTyper,SpecChips,MatchArrows,Receipt,CapacityBadges,QuestionCard}.tsx
│  ├─ quote/{QuoteTable,TotalsBlock,WhyPopover,VersionPicker}.tsx
│  ├─ diff/{DiffView,DiffLine,TotalsDelta}.tsx
│  ├─ console/{InboxList,JobHeader,ActionRail,PaymentsCard,AuditTimeline,MarginCard,CapacityCard}.tsx
│  ├─ landing/*.tsx                      # Hero, PainStrip, HowItWorks, AIvsCode, OneEngine, Privacy, Footer (§8.1)
│  ├─ ratecard/{ItemsTable,TierDrawer,CompanionDrawer,RulesForm,ImportReview}.tsx
│  ├─ inventory/{InventoryTable,BookingsCalendar,BookingDialog}.tsx
│  ├─ sandbox/{CompanySwitcher,SampleCards,Recorder,DemoBanner}.tsx
│  └─ ui/                                # shadcn/ui generated
├─ supabase/
│  ├─ migrations/0001_init.sql           # tables, types, indexes, triggers
│  ├─ migrations/0002_rls.sql            # RLS + helper functions
│  ├─ migrations/0003_functions.sql      # rl_hit, next_client_label, next_quote_version, create_quote_version, delete_job, delete_workspace
│  ├─ migrations/0004_storage.sql        # buckets + storage policies
│  └─ seed.sql                           # Demo AV Co + Demo Dapur (generated by scripts/seed.ts)
├─ scripts/
│  ├─ seed.ts                            # source of truth for seed data (writes seed.sql or inserts)
│  ├─ set-telegram-webhook.ts
│  ├─ eval-extraction.ts                 # runs fixtures/eval through provider, prints accuracy table
│  ├─ import-tsl.ts                      # loads private CSVs (templates/ratecard/*.csv) into the TSL workspace (B32)
│  ├─ ilmu-smoke.ts  tg-probe.ts         # human-run live checks (B26, B34)
│  └─ check-engine-purity.sh             # CI grep for forbidden code in lib/engine, lib/pipeline (B06)
├─ templates/ratecard/*.csv              # header-only CSV templates (no real data in Git)
├─ docs/                                 # AGENT_RULES.md, ilmucode-log.md, specs/, eval-results.md, security-pass.md, img/
├─ fixtures/
│  ├─ sandbox/{s1-manglish-promoter,s2-bm-agency,s3-vague-led,s4-change-order,s5-kenduri,s6-caterer-change,s7-date-move}.json
│  └─ eval/*.json                        # transcript + expected JobSpec (owner-verified)
├─ public/samples/*.mp3                  # sample audio voiced by the team (consented)
├─ tests/e2e/{sandbox.spec.ts,console.spec.ts,quote-page.spec.ts}
├─ tests/db/rls.test.ts                  # cross-tenant isolation (NFR-13), `pnpm test:db`
├─ tests/security/*.test.ts              # FR-14 send targets, headers, PII grep (B73)
├─ middleware.ts                         # /console/** auth guard
├─ next.config.ts                        # security headers (§11.1)
├─ eslint.config.mjs  playwright.config.ts
├─ .github/workflows/ci.yml              # lint, typecheck, vitest --coverage, playwright (AI_PROVIDER=mock), gitleaks
├─ .github/workflows/keep-warm.yml       # schedule every 6 h: curl $APP_URL/api/health?deep=1 (keeps Supabase from pausing)
├─ vercel.json                           # cron: /api/cron/daily once a day (Hobby plan allows daily crons only)
├─ vitest.config.ts                      # coverage thresholds: lib/engine 100%
└─ README.md                             # architecture diagram, eval table, ILMUcode notes, 3rd-party list
```

Import boundary (enforce with ESLint `no-restricted-imports`): `lib/engine/**` may import only `lib/engine/**` and `lib/domain/**` (types + Zod). Nothing in `lib/engine` may be `async`.

---

## 3. Database schema (Supabase Postgres)

### 3.1 `supabase/migrations/0001_init.sql`

```sql
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists btree_gist;

-- ---------- enums ----------
create type member_role       as enum ('owner','manager','viewer');
create type unit_type         as enum ('per_day','per_unit','per_pax','flat','per_hour');
create type tier_basis        as enum ('quantity','pax','days');
create type consumption_basis as enum ('quantity','pax','fixed');
create type rule_kind         as enum ('tax','deposit','multi_day_discount','rehearsal_day',
                                       'minimum_charge','surcharge','margin_guardrail','overtime');
create type event_source      as enum ('real_user','real_revoiced','team_test','judge_sandbox','seed');
-- real_user: genuine TSL enquiry; real_revoiced: real enquiry re-voiced by TSL with details removed (disclosed on /bukti);
-- team_test: anything created by a member with memberships.is_team = true (excluded from /bukti, PRD FR-24).
create type channel_kind      as enum ('telegram','web','sandbox','seed');
create type job_status        as enum ('new','needs_answer','draft_ready','approved','sent',
                                       'accepted','completed','cancelled');
create type booking_status    as enum ('tentative','confirmed','released');
create type question_status   as enum ('open','answered','dismissed');
create type change_status     as enum ('pending','needs_answer','applied','rejected');
create type run_status        as enum ('queued','running','done','failed');
create type run_kind          as enum ('new_job','change','auto');

-- ---------- tenancy ----------
create table workspaces (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name         text not null,                         -- shown on quotes/PDF ("Demo AV Co")
  vertical     text not null default 'generic',       -- 'av' | 'catering' | 'tailor' | 'print' | 'generic'
  is_demo      boolean not null default false,
  data_source  event_source not null default 'team_test', -- safe default: never counts as real; set 'real_user' explicitly for TSL's workspace, 'seed' for demos
  brand        jsonb not null default '{}'::jsonb,    -- {logo_path, primary_hex, accent_hex, footer_note, address_line}
  config       jsonb not null default '{}'::jsonb,    -- VerticalConfig (Zod, §4.3)
  tone         jsonb not null default '{}'::jsonb,    -- {default_language, sign_off, sample_replies[]}
  timezone     text not null default 'Asia/Kuala_Lumpur',
  currency     char(3) not null default 'MYR',
  created_at   timestamptz not null default now()
);

create table memberships (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         member_role not null default 'owner',
  is_team      boolean not null default false,   -- hackathon team member: their activity is tagged team_test
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index memberships_user_idx on memberships(user_id);

-- ---------- rate card ----------
create table rate_cards (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces(id) on delete cascade,
  name           text not null,
  version        int  not null default 1,
  is_active      boolean not null default false,
  effective_from date not null default current_date,
  notes          text,
  created_at     timestamptz not null default now(),
  unique (workspace_id, version)
);
create unique index rate_cards_one_active on rate_cards(workspace_id) where is_active;

create table rate_items (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references workspaces(id) on delete cascade,
  rate_card_id         uuid not null references rate_cards(id) on delete cascade,
  code                 text not null check (code ~ '^[A-Z0-9-]{2,24}$'),
  name                 text not null,
  name_ms              text,
  description          text,
  category             text not null,          -- key from VerticalConfig.categories
  unit_type            unit_type not null,
  unit_label           text not null default 'unit', -- 'pcs','sqm','pax','person','set','job','hour'
  rate_sen             bigint not null check (rate_sen >= 0),  -- used when no tiers
  cost_sen             bigint check (cost_sen >= 0),           -- null = unknown (margin guardrail)
  tier_basis           tier_basis,             -- null = no tiers
  aliases              text[] not null default '{}',
  is_package           boolean not null default false,
  presets              jsonb not null default '[]'::jsonb, -- [{id,label,label_ms,size:{width_m,height_m}} | {id,label,quantity}]
  companions           jsonb not null default '[]'::jsonb, -- [{code, mode:'per_job'|'per_unit'|'per_pax', qty?, ratio?}]
  rehearsal_applicable boolean not null default true,
  ot_eligible          boolean not null default false,  -- crew roles that accrue overtime
  min_qty              int,
  max_qty              int,
  sort_order           int not null default 100,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  unique (rate_card_id, code)
);
create index rate_items_ws_idx on rate_items(workspace_id, rate_card_id) where active;
create index rate_items_aliases_gin on rate_items using gin (aliases);

create table rate_item_tiers (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rate_item_id uuid not null references rate_items(id) on delete cascade,
  tier_label   text not null,                 -- 'A','B','C'
  min_value    int  not null check (min_value >= 0),
  max_value    int,                           -- null = no upper bound
  rate_sen     bigint not null check (rate_sen >= 0),
  cost_sen     bigint check (cost_sen >= 0),
  description  text,                          -- "2x line array + 4 subs, up to 2,000 pax"
  unique (rate_item_id, tier_label),
  check (max_value is null or max_value >= min_value)
);
create index rate_item_tiers_item_idx on rate_item_tiers(rate_item_id, min_value);

create table rules (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rate_card_id uuid not null references rate_cards(id) on delete cascade,
  kind         rule_kind not null,
  name         text not null,
  params       jsonb not null,                -- validated by lib/domain/rules-params.ts
  priority     int not null default 100,      -- lower runs first within a kind
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index rules_ws_idx on rules(workspace_id, rate_card_id, kind) where active;
-- at most one active tax / deposit / rehearsal / minimum / margin / overtime rule per card
create unique index rules_single_kind on rules(rate_card_id, kind)
  where active and kind in ('tax','deposit','rehearsal_day','minimum_charge','margin_guardrail','overtime','multi_day_discount');

-- ---------- inventory & bookings ----------
create table inventory_items (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  code              text not null check (code ~ '^[A-Z0-9-]{2,24}$'),
  name              text not null,
  unit_label        text not null default 'pcs',   -- 'pcs','sqm','pax/day','vehicle'
  quantity_owned    int  not null check (quantity_owned >= 0),
  subrent_cost_sen  bigint check (subrent_cost_sen >= 0), -- per unit per day, null = cannot sub-rent
  subrent_label     text,                          -- "Partner rental (KL)" - no contact details
  tight_threshold_bps int not null default 1000,   -- spare < 10% of owned => "tight"
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  unique (workspace_id, code)
);

create table rate_item_inventory (
  rate_item_id      uuid not null references rate_items(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  basis             consumption_basis not null default 'quantity',
  qty_per           int not null default 1 check (qty_per > 0),
  primary key (rate_item_id, inventory_item_id)
);

create table clients (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  label        text not null check (label ~ '^Client [A-Z]{1,2}[0-9]{0,3}$'), -- anonymised ONLY
  kind         text not null default 'unknown' check (kind in ('agency','promoter','corporate','private','unknown')),
  created_at   timestamptz not null default now(),
  unique (workspace_id, label)
);

create table jobs (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  client_id           uuid references clients(id) on delete set null,
  title               text not null,               -- "MITEC dinner, 1,500 pax"
  status              job_status not null default 'new',
  spec                jsonb not null,              -- current JobSpec (latest, incl. unapproved changes)
  current_version_id  uuid,                        -- FK added below (circular)
  approved_version_id uuid,
  event_start         date,
  event_end           date,
  venue_label         text,
  public_token        text unique check (public_token ~ '^[A-Za-z0-9]{22}$'),
  source              event_source not null default 'team_test',
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index jobs_ws_updated_idx on jobs(workspace_id, updated_at desc);
create index jobs_ws_status_idx  on jobs(workspace_id, status);

create table bookings (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid references jobs(id) on delete cascade,   -- null = external/manual booking
  label        text not null,                                -- "KLCC corporate gala (Client K)"
  start_date   date not null,
  end_date     date not null,
  status       booking_status not null default 'tentative',
  source       event_source not null default 'team_test',
  created_at   timestamptz not null default now(),
  check (end_date >= start_date)
);
create unique index bookings_one_per_job on bookings(job_id) where job_id is not null and status <> 'released';
create index bookings_ws_dates_idx on bookings using gist (workspace_id, daterange(start_date, end_date, '[]'));

create table allocations (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  booking_id        uuid not null references bookings(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  quantity          int  not null check (quantity > 0),
  start_date        date not null,
  end_date          date not null,
  check (end_date >= start_date)
);
create index allocations_item_dates_idx on allocations
  using gist (inventory_item_id, daterange(start_date, end_date, '[]'));
create index allocations_booking_idx on allocations(booking_id);

-- ---------- inbound + pipeline ----------
create table inbound_messages (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  job_id              uuid references jobs(id) on delete set null,
  channel             channel_kind not null,
  kind                text not null check (kind in ('voice','text')),
  audio_path          text,                 -- storage path in bucket audio-temp; null after deletion
  audio_mime          text,
  audio_duration_s    numeric(6,1),
  audio_deleted_at    timestamptz,
  transcript_redacted text,                 -- ONLY redacted text is ever stored
  language            text check (language in ('ms','en','mixed')),
  language_spans      jsonb,                -- [{start,end,lang:'ms'|'en'}] char offsets
  asr_provider        text,
  received_at         timestamptz not null default now(),  -- clock for "voice note -> approved"
  telegram_message_id bigint,
  source              event_source not null default 'team_test'
);
create index inbound_ws_idx on inbound_messages(workspace_id, received_at desc);
create index inbound_audio_pending_idx on inbound_messages(received_at) where audio_path is not null;

create table pipeline_runs (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references workspaces(id) on delete cascade,
  job_id             uuid references jobs(id) on delete cascade,
  inbound_message_id uuid references inbound_messages(id) on delete set null,
  kind               run_kind not null default 'auto',
  status             run_status not null default 'queued',
  stage              text,
  result             jsonb,          -- provisional QuoteResult / ops / question while waiting
  error_code         text,
  error_message      text,
  timings_ms         jsonb not null default '{}'::jsonb, -- {asr: 4210, extract: 3100, engine: 12, ...}
  created_at         timestamptz not null default now(),
  started_at         timestamptz,
  finished_at        timestamptz
);
create index pipeline_runs_job_idx on pipeline_runs(job_id, created_at desc);

create table pipeline_run_events (
  id      bigserial primary key,
  run_id  uuid not null references pipeline_runs(id) on delete cascade,
  seq     int not null,
  type    text not null,
  payload jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now(),
  unique (run_id, seq)
);

-- ---------- quotes ----------
create table quote_versions (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references workspaces(id) on delete cascade,
  job_id                uuid not null references jobs(id) on delete cascade,
  version               int  not null check (version >= 1),
  parent_version_id     uuid references quote_versions(id),
  spec                  jsonb not null,   -- JobSpec snapshot used
  snapshot              jsonb not null,   -- QuoteResult (lines, totals, warnings, capacity, gear/crew lists)
  subtotal_sen          bigint not null,
  tax_sen               bigint not null,
  total_sen             bigint not null,
  deposit_required_sen  bigint not null,
  amount_paid_sen       bigint not null,
  balance_due_sen       bigint not null,
  rate_card_id          uuid not null references rate_cards(id),
  engine_version        text not null,    -- e.g. '1.0.0' from lib/engine/index.ts
  inbound_message_id    uuid references inbound_messages(id) on delete set null,
  change_request_id     uuid,             -- FK added below
  source                event_source not null default 'team_test',
  created_by            uuid references auth.users(id),
  created_at            timestamptz not null default now(),
  unique (job_id, version)
);
create index quote_versions_job_idx on quote_versions(job_id, version desc);

alter table jobs add constraint jobs_current_version_fk
  foreign key (current_version_id) references quote_versions(id) deferrable initially deferred;
alter table jobs add constraint jobs_approved_version_fk
  foreign key (approved_version_id) references quote_versions(id) deferrable initially deferred;

create table change_requests (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references workspaces(id) on delete cascade,
  job_id             uuid not null references jobs(id) on delete cascade,
  inbound_message_id uuid references inbound_messages(id) on delete set null,
  base_version_id    uuid not null references quote_versions(id),
  ops                jsonb not null,              -- ChangeOp[] (validated)
  summary            text,                        -- "Cancel 4 follow-spots; +2 rehearsal days; +3-ton lorry"
  status             change_status not null default 'pending',
  result_version_id  uuid references quote_versions(id),
  created_at         timestamptz not null default now()
);
create index change_requests_job_idx on change_requests(job_id, created_at desc);
alter table quote_versions add constraint quote_versions_cr_fk
  foreign key (change_request_id) references change_requests(id);

create table questions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  job_id            uuid not null references jobs(id) on delete cascade,
  run_id            uuid references pipeline_runs(id) on delete set null,
  change_request_id uuid references change_requests(id) on delete cascade,
  ambiguity_code    text not null,  -- 'MISSING_SIZE','MISSING_PAX','ITEM_AMBIGUOUS', ...
  field_path        text not null,  -- 'lines[l4].size', 'pax', 'show_dates'
  prompt            text not null,  -- question text shown to owner
  options           jsonb not null, -- [{id, label, ops: ChangeOp[]}]  (2-4)
  allow_free_text   boolean not null default true,
  status            question_status not null default 'open',
  answer            jsonb,          -- {option_id} | {free_text, ops}
  answered_by       uuid references auth.users(id),
  answered_via      channel_kind,
  answered_at       timestamptz,
  created_at        timestamptz not null default now(),
  check (jsonb_array_length(options) between 2 and 4)
);
create unique index questions_one_open_per_job on questions(job_id) where status = 'open';

create table approvals (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  job_id           uuid not null references jobs(id) on delete cascade,
  quote_version_id uuid not null unique references quote_versions(id),
  approved_by      uuid not null references auth.users(id),
  channel          channel_kind not null,
  approved_at      timestamptz not null default now(),
  warnings_overridden text[] not null default '{}',
  reply_draft      text,
  pdf_path         text            -- bucket 'quotes'
);
create index approvals_job_idx on approvals(job_id, approved_at desc);

create table quote_acceptances (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  quote_version_id uuid not null unique references quote_versions(id),
  accepted_at      timestamptz not null default now(),
  ip_hash          text            -- sha256(ip + IP_HASH_SALT), never the raw IP
);

create table payments (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  amount_sen   bigint not null check (amount_sen > 0),
  kind         text not null check (kind in ('deposit','balance','other')),
  received_on  date not null,
  note         text check (note is null or (length(note) <= 140 and note !~ '[0-9]{8,}')), -- no account numbers
  recorded_by  uuid references auth.users(id),
  created_at   timestamptz not null default now()
);
create index payments_job_idx on payments(job_id);

-- ---------- audit ----------
create table events (
  id               bigserial primary key,
  workspace_id     uuid references workspaces(id) on delete cascade,
  job_id           uuid references jobs(id) on delete set null,
  quote_version_id uuid references quote_versions(id) on delete set null,
  run_id           uuid,
  actor_type       text not null check (actor_type in ('user','system','ai','client','anonymous')),
  actor_id         uuid,
  source           event_source not null,
  type             text not null,           -- see §11.6 catalogue
  payload          jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index events_ws_time_idx   on events(workspace_id, created_at desc);
create index events_job_time_idx  on events(job_id, created_at);
create index events_bukti_idx     on events(workspace_id, type, created_at) where source = 'real_user';

-- ---------- telegram ----------
create table telegram_links (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  telegram_user_id bigint not null unique,
  chat_id          bigint not null,
  active           boolean not null default true,
  linked_at        timestamptz not null default now()
);
create table telegram_updates (                 -- webhook de-dup: insert ... on conflict do nothing; 0 rows => repeat, ignore
  update_id    bigint primary key,
  received_at  timestamptz not null default now()
);
create table telegram_outbound (                -- bot messages that belong to a job: reply_to_message -> job (§7.1 routing)
  chat_id      bigint not null,
  message_id   bigint not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  sent_at      timestamptz not null default now(),
  primary key (chat_id, message_id)
);
create table telegram_link_codes (
  code         text primary key check (code ~ '^[0-9]{6}$'),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  expires_at   timestamptz not null,
  used_at      timestamptz
);

-- ---------- rate card import ----------
create table ratecard_imports (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  file_path    text not null,             -- bucket 'imports' (deleted after confirm/24 h)
  file_kind    text not null check (file_kind in ('image','csv','text')),
  status       text not null default 'proposed' check (status in ('proposed','confirmed','discarded','failed')),
  proposed     jsonb,                     -- ImportProposal
  created_by   uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  confirmed_at timestamptz
);

-- ---------- rate limiting (secret-key server client only) ----------
create table rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        int not null default 0,
  primary key (key, window_start)
);

-- ---------- workspace_id indexes for RLS policy columns (tables without one above) ----------
create index rate_item_tiers_ws_idx     on rate_item_tiers(workspace_id);
create index rate_item_inventory_ws_idx on rate_item_inventory(workspace_id);
create index allocations_ws_idx         on allocations(workspace_id);
create index pipeline_runs_ws_idx       on pipeline_runs(workspace_id);
create index quote_versions_ws_idx      on quote_versions(workspace_id);
create index change_requests_ws_idx     on change_requests(workspace_id);
create index questions_ws_idx           on questions(workspace_id);
create index approvals_ws_idx           on approvals(workspace_id);
create index quote_acceptances_ws_idx   on quote_acceptances(workspace_id);
create index payments_ws_idx            on payments(workspace_id);
create index telegram_links_ws_idx      on telegram_links(workspace_id);
create index ratecard_imports_ws_idx    on ratecard_imports(workspace_id);

-- ---------- immutability ----------
-- The ONLY bypass is the transaction-local flag `setia.allow_purge = 'on'`, set exclusively inside
-- public.delete_job / public.delete_workspace (§3.3, FR-35) and the demo-only seed reset.
create or replace function forbid_mutation() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('setia.allow_purge', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end $$;
create trigger quote_versions_immutable before update or delete on quote_versions
  for each row execute function forbid_mutation();
create trigger events_append_only before update or delete on events
  for each row execute function forbid_mutation();
create trigger approvals_immutable before update or delete on approvals
  for each row execute function forbid_mutation();
-- NOTE: demo reset (scripts/seed.ts, direct Postgres connection) runs `begin; set local setia.allow_purge = 'on';`
-- then deletes rows WHERE workspace_id IN (demo ids), then `commit;`. (Not session_replication_role: hosted
-- Supabase's postgres role is not a superuser.)

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger jobs_touch before update on jobs for each row execute function touch_updated_at();
```

### 3.2 `supabase/migrations/0002_rls.sql`

```sql
-- Helpers live in a non-exposed `private` schema, are SECURITY DEFINER with an empty search_path
-- (fully-qualified names), and wrap auth.uid() in a sub-select so it is evaluated once per statement.
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.my_workspace_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.workspace_id from public.memberships m where m.user_id = (select auth.uid());
$$;

create or replace function private.has_role(ws uuid, roles public.member_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
                 where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any(roles));
$$;
grant execute on function private.my_workspace_ids() to authenticated;
grant execute on function private.has_role(uuid, public.member_role[]) to authenticated;

alter table workspaces enable row level security;
create policy workspaces_select on workspaces for select to authenticated
  using (id in (select private.my_workspace_ids()));
create policy workspaces_update on workspaces for update to authenticated
  using (private.has_role(id, '{owner}')) with check (private.has_role(id, '{owner}'));

alter table memberships enable row level security;
create policy memberships_select on memberships for select to authenticated
  using (user_id = (select auth.uid()) or workspace_id in (select private.my_workspace_ids()));
create policy memberships_owner_write on memberships for all to authenticated
  using (private.has_role(workspace_id, '{owner}')) with check (private.has_role(workspace_id, '{owner}'));

-- Members can READ everything in their workspace.
do $$
declare t text;
begin
  foreach t in array array[
    'rate_cards','rate_items','rate_item_tiers','rules','inventory_items','rate_item_inventory',
    'clients','jobs','bookings','allocations','inbound_messages','pipeline_runs',
    'quote_versions','change_requests','questions','approvals','quote_acceptances',
    'payments','events','telegram_links','ratecard_imports']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (workspace_id in (select private.my_workspace_ids()))',
                   t || '_member_select', t);
  end loop;
end $$;

-- Owners/managers may WRITE configuration directly from the browser (rate card editor, calendar).
do $$
declare t text;
begin
  foreach t in array array[
    'rate_cards','rate_items','rate_item_tiers','rules','inventory_items','rate_item_inventory',
    'bookings','allocations','clients']
  loop
    execute format(
      'create policy %I on %I for all to authenticated using (private.has_role(workspace_id, %L)) with check (private.has_role(workspace_id, %L))',
      t || '_editor_write', t, '{owner,manager}', '{owner,manager}');
  end loop;
end $$;

-- pipeline_run_events has no workspace_id: join through the run.
alter table pipeline_run_events enable row level security;
create policy pre_member_select on pipeline_run_events for select to authenticated
  using (exists (select 1 from pipeline_runs r where r.id = run_id and r.workspace_id in (select private.my_workspace_ids())));

-- Every policy column (workspace_id) is indexed in 0001 (explicit index block before the immutability section).
-- Tables with NO authenticated write policy (writes only via the secret-key server client in route handlers after
-- assertMember()): jobs, inbound_messages, pipeline_runs, pipeline_run_events, quote_versions,
-- change_requests, questions, approvals, quote_acceptances, payments, events, telegram_links,
-- ratecard_imports.
alter table telegram_outbound   enable row level security;  -- secret key only (no policies)
alter table telegram_link_codes enable row level security;  -- secret key only (no policies)
alter table telegram_updates    enable row level security;  -- secret key only (no policies)
alter table rate_limits        enable row level security;   -- secret key only (no policies)
-- anon role has NO policies anywhere. Public pages (/q, /bukti, /cuba) read via the secret-key client on the server.
```

### 3.3 `supabase/migrations/0003_functions.sql`

```sql
-- Fixed-window rate limiter. Returns true if the hit is allowed.
create or replace function public.rl_hit(p_key text, p_window_seconds int, p_limit int)
returns boolean language plpgsql security definer set search_path = public as $$
declare ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
        c int;
begin
  insert into rate_limits(key, window_start, count) values (p_key, ws, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1
  returning count into c;
  return c <= p_limit;
end $$;
revoke all on function public.rl_hit(text, int, int) from public, anon, authenticated;

-- Anonymised client labels: Client A..Z, AA..AZ, ...
create or replace function public.next_client_label(ws uuid) returns text
language plpgsql security definer set search_path = public as $$
declare n int; s text := ''; begin
  select count(*) into n from clients where workspace_id = ws;
  n := n + 1;
  while n > 0 loop s := chr(65 + ((n - 1) % 26)) || s; n := (n - 1) / 26; end loop;
  return 'Client ' || s;
end $$;

-- Allocate next version number atomically (call inside the insert transaction).
create or replace function public.next_quote_version(p_job uuid) returns int
language plpgsql volatile security definer set search_path = public as $$
declare v int;
begin
  perform pg_advisory_xact_lock(hashtext(p_job::text));   -- serialises concurrent drafts per job
  select coalesce(max(version), 0) + 1 into v from quote_versions where job_id = p_job;
  return v;
end $$;
-- Single RPC used by the pipeline to persist a draft atomically.
create or replace function public.create_quote_version(
  p_job uuid, p_parent uuid, p_spec jsonb, p_snapshot jsonb, p_rate_card uuid,
  p_engine text, p_inbound uuid, p_change uuid, p_source event_source, p_user uuid)
returns quote_versions language plpgsql security definer set search_path = public as $$
declare ws uuid; v int; qv quote_versions;
begin
  select workspace_id into ws from jobs where id = p_job;
  v := public.next_quote_version(p_job);
  insert into quote_versions(workspace_id, job_id, version, parent_version_id, spec, snapshot,
    subtotal_sen, tax_sen, total_sen, deposit_required_sen, amount_paid_sen, balance_due_sen,
    rate_card_id, engine_version, inbound_message_id, change_request_id, source, created_by)
  values (ws, p_job, v, p_parent, p_spec, p_snapshot,
    (p_snapshot->'totals'->>'subtotal_sen')::bigint, (p_snapshot->'totals'->>'tax_sen')::bigint,
    (p_snapshot->'totals'->>'total_sen')::bigint, (p_snapshot->'totals'->>'deposit_required_sen')::bigint,
    (p_snapshot->'totals'->>'amount_paid_sen')::bigint, (p_snapshot->'totals'->>'balance_due_sen')::bigint,
    p_rate_card, p_engine, p_inbound, p_change, p_source, p_user)
  returning * into qv;
  update jobs set current_version_id = qv.id, spec = p_spec, status = 'draft_ready' where id = p_job;
  return qv;
end $$;

-- FR-35 hard deletion. Called only by DELETE /api/jobs/:id and DELETE /api/workspaces/:id (owner, after assertMember);
-- the route also removes Storage objects under quotes/{ws}/{job}/ (or every bucket prefix {ws}/ for a workspace).
create or replace function public.delete_job(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('setia.allow_purge', 'on', true);          -- transaction-local
  delete from quote_acceptances where quote_version_id in (select id from quote_versions where job_id = p_job);
  delete from events            where job_id = p_job;
  delete from inbound_messages  where job_id = p_job;           -- transcripts
  delete from jobs              where id = p_job;               -- cascades versions, approvals, questions, payments, bookings, runs
end $$;
create or replace function public.delete_workspace(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('setia.allow_purge', 'on', true);
  delete from workspaces where id = p_ws;                       -- cascades every workspace-scoped table
end $$;

-- SECURITY DEFINER functions are executable by PUBLIC by default: lock every one of them to the secret-key client.
revoke all on function public.next_client_label(uuid)       from public, anon, authenticated;
revoke all on function public.next_quote_version(uuid)      from public, anon, authenticated;
revoke all on function public.create_quote_version(uuid, uuid, jsonb, jsonb, uuid, text, uuid, uuid, event_source, uuid)
  from public, anon, authenticated;
revoke all on function public.delete_job(uuid)              from public, anon, authenticated;
revoke all on function public.delete_workspace(uuid)        from public, anon, authenticated;
```
`bukti_stats` is implemented in TS (`lib/db/queries/bukti.ts`, §7.10), not SQL, for clarity.

### 3.4 `supabase/migrations/0004_storage.sql`

```sql
insert into storage.buckets (id, name, public) values
  ('audio-temp','audio-temp', false),   -- raw voice notes, deleted after ASR, purged hourly
  ('quotes','quotes', false),           -- PDFs; served via signed URLs (10 min)
  ('imports','imports', false),         -- rate card photos/CSV; deleted after confirm or 24 h
  ('brand','brand', true)               -- logos only
on conflict (id) do nothing;
-- No storage.objects policies for audio-temp / quotes / imports: secret-key server client only.
create policy brand_read on storage.objects for select using (bucket_id = 'brand');
create policy brand_owner_write on storage.objects for insert to authenticated
  with check (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'));
create policy brand_owner_update on storage.objects for update to authenticated   -- re-uploading logo.png (upsert)
  using (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'))
  with check (bucket_id = 'brand' and private.has_role((storage.foldername(name))[1]::uuid, '{owner}'));
```
Path conventions: `audio-temp/{workspace_id}/{inbound_message_id}.{ext}`, `quotes/{workspace_id}/{job_id}/v{n}.pdf`, `imports/{workspace_id}/{import_id}.{ext}`, `brand/{workspace_id}/logo.png`.


---

## 4. Domain model (vertical-agnostic)

AV vs catering vs tailor differences live in **data** (rate items, tiers, companions, rules, `workspace.config`). The engine has no `if (vertical === 'av')` anywhere. A CI grep fails the build if `lib/engine` or `lib/pipeline` contains the strings `'av'`, `'catering'`, `LED`, `pax <`, etc. outside fixtures.

### 4.1 `lib/domain/jobspec.ts`

```ts
import { z } from 'zod';

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const Size = z.object({ width_m: z.number().positive().max(100), height_m: z.number().positive().max(50) });

export const LineRequest = z.object({
  id: z.string().regex(/^l\d{1,3}$/),             // stable within a job: l1, l2, ... never reused
  item_ref: z.string().regex(/^[A-Z0-9-]{2,24}$/).nullable(), // rate item code; null = not resolved
  free_text: z.string().max(120),                 // client's words, PII-redacted
  quantity: z.number().int().positive().nullable(), // null = not stated (per_pax lines default to job pax)
  size: Size.nullable(),                          // for unit_label 'sqm': quantity derived from size
  preset_id: z.string().nullable(),               // chosen rate_items.presets[].id
  days: z.number().int().positive().nullable(),   // null = number of show days
  hours: z.number().positive().nullable(),        // per_hour items: hours per unit (total)
  pax: z.number().int().positive().nullable(),    // per-line pax override (per_pax items)
  notes: z.string().max(200).nullable(),
  confidence: z.number().min(0).max(1),
  origin: z.enum(['extracted', 'answer', 'owner', 'change']),
});
export type LineRequest = z.infer<typeof LineRequest>;

export const JobSpec = z.object({
  schema_version: z.literal(1),
  title: z.string().max(80),                      // "MITEC dinner, 1,500 pax"
  event_type: z.string().max(40).nullable(),      // "corporate dinner", "kenduri kahwin"
  venue: z.object({ label: z.string().max(80), city: z.string().max(40).nullable() }).nullable(),
  show_dates: z.array(IsoDate).max(31),           // sorted, unique; [] = unknown
  rehearsal_dates: z.array(IsoDate).max(14),      // sorted, unique, disjoint from show_dates
  pax: z.number().int().positive().max(100000).nullable(),
  hours_per_day: z.number().positive().max(24).nullable(),
  flags: z.record(z.string(), z.boolean()).default({}), // e.g. { outstation: true }
  client_label: z.string().nullable(),            // "Client A" — never a real name
  lines: z.array(LineRequest).max(60),
  language: z.enum(['ms', 'en', 'mixed']),
  field_confidence: z.record(z.string(), z.number().min(0).max(1)).default({}), // keys: show_dates, venue, pax
  assumptions: z.array(z.string().max(160)).default([]), // shown in UI, e.g. "Rehearsal on 12–13 Dec 2026 (days before show)"
  next_line_seq: z.number().int().positive(),     // for allocating l{n}
});
export type JobSpec = z.infer<typeof JobSpec>;

// Lives here (not in lib/ai) so lib/engine/ambiguities.ts can import it without breaking the import boundary.
export type Prematch = { phrase: string; code: string; alias: string; score: number; span: [number, number] };
```

### 4.2 `lib/domain/ops.ts` — change operations

```ts
const Target = z.union([z.object({ line_id: z.string() }), z.object({ item_ref: z.string() })]);
const Evidence = { evidence: z.string().max(160), confidence: z.number().min(0).max(1) };

export const ChangeOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_line'), line: LineRequest.omit({ id: true, origin: true }), ...Evidence }),
  z.object({ op: z.literal('remove_line'), target: Target, ...Evidence }),
  z.object({ op: z.literal('update_line'), target: Target,
    set: z.object({ quantity: z.number().int().positive().optional(), size: Size.optional(),
      days: z.number().int().positive().optional(), hours: z.number().positive().optional(),
      pax: z.number().int().positive().optional(), item_ref: z.string().optional(),
      preset_id: z.string().optional() }), ...Evidence }),
  z.object({ op: z.literal('set_show_dates'), dates: z.array(IsoDate).min(1), ...Evidence }),
  z.object({ op: z.literal('set_rehearsal'), count: z.number().int().min(0).max(14),
    dates: z.array(IsoDate).nullable(), ...Evidence }),        // dates null => engine default placement
  z.object({ op: z.literal('set_pax'), pax: z.number().int().positive(), ...Evidence }),
  z.object({ op: z.literal('set_venue'), venue: z.object({ label: z.string(), city: z.string().nullable() }), ...Evidence }),
  z.object({ op: z.literal('set_hours_per_day'), hours: z.number().positive().max(24), ...Evidence }),
  z.object({ op: z.literal('set_flag'), flag: z.string(), value: z.boolean(), ...Evidence }),
  z.object({ op: z.literal('note'), text: z.string().max(200), ...Evidence }),
]);
export type ChangeOp = z.infer<typeof ChangeOp>;
```
Question options and manual console edits are also expressed as `ChangeOp[]` — one mutation path for everything.

### 4.3 `lib/domain/vertical-config.ts` — stored in `workspaces.config`

```ts
export const VerticalConfig = z.object({
  vertical_label: z.string(),                   // "live event AV production" | "catering (kenduri, corporate)"
  labels: z.object({
    job: z.string(), job_ms: z.string(),        // "Show"/"Majlis"
    show_day: z.string(), show_day_ms: z.string(),
    pax: z.string(), pax_ms: z.string(),        // "pax"/"tetamu"
  }),
  categories: z.array(z.object({
    key: z.string(), label: z.string(), label_ms: z.string(),
    order: z.number().int(),
    gear_list: z.boolean().default(false),      // appears in gear list / diff
    crew_list: z.boolean().default(false),      // appears in crew call / diff
  })),
  required_fields: z.array(z.enum(['show_dates', 'venue', 'pax'])),
  extraction_hints: z.array(z.string().max(160)).max(30), // glossary lines injected in prompt
  thresholds: z.object({
    min_line_confidence: z.number().default(0.6),
    min_field_confidence: z.number().default(0.7),
    alias_prematch_min: z.number().default(0.5),
    max_questions_per_run: z.number().int().default(3),
  }),
  rehearsal_placement: z.enum(['before_show', 'none']).default('before_show'),
  pdf: z.object({ show_explanations: z.boolean().default(true), language: z.enum(['en','ms','both']).default('en'),
    terms: z.array(z.string()).default([]) }),
  baseline: z.object({ median_minutes_to_quote: z.number().nullable(), note: z.string() }).nullable(), // for /bukti
});
```

| Concern | Demo AV Co (data) | Demo Dapur (data) |
|---|---|---|
| Unit of scale | `SND-LA-PKG` tiered by **pax**; LED tiered by **sqm** | Menu items `per_pax`, tiered by **pax** |
| Auto-added lines | companions: console, crew, RF coord, generator, truck | companions: servers 1 per 50 pax, delivery |
| Capacity | 16 moving heads, 2 consoles, 48 sqm P4.8 ... | kitchen 600 pax/day, 2 vans |
| Rules | SST registered: equipment (rental) 6%, crew (services) 8%, transport 8%; deposit 50% of pre-SST subtotal; multi-day discount, rehearsal 50%/100%, min RM1,500, outstation +10% | SST registered: all categories 6% (F&B); deposit 30% of total, weekend +5% on food, min RM1,000 |
| Required fields | show_dates | show_dates, pax |

---

## 5. Engine specification (`lib/engine`, pure TypeScript)

### 5.1 Types (`lib/engine/types.ts`)

```ts
export type UnitType = 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour';
export type Tier = { label: string; min: number; max: number | null; rate_sen: number; cost_sen: number | null };
export type Companion = { code: string; mode: 'per_job' | 'per_unit' | 'per_pax'; qty?: number; ratio?: number };
export type Preset = { id: string; label: string; label_ms?: string; size?: { width_m: number; height_m: number }; quantity?: number };

export type CatalogueItem = {
  code: string; name: string; name_ms?: string; category: string;
  unit_type: UnitType; unit_label: string;
  rate_sen: number; cost_sen: number | null;
  tier_basis: 'quantity' | 'pax' | 'days' | null; tiers: Tier[];     // sorted by min asc
  aliases: string[]; is_package: boolean; presets: Preset[];
  companions: Companion[]; rehearsal_applicable: boolean; ot_eligible: boolean;
  sort_order: number;
  inventory: { inventory_code: string; basis: 'quantity' | 'pax' | 'fixed'; qty_per: number }[];
};
export type Catalogue = { items: Record<string, CatalogueItem>; categoryOrder: Record<string, number>;
  categoryLabels: Record<string, string>;                 // from VerticalConfig.categories[].label (used in SST group labels)
  gearCategories: string[]; crewCategories: string[] };
export type ResolvedLine = { item: CatalogueItem; spec_line_id: string | null; origin: 'requested' | 'companion';
  quantity: number; days: number; hours: number | null; pax: number | null;
  size: { width_m: number; height_m: number } | null; parent_codes: string[] };

export type RuleSet = {
  // SST is per workspace AND per line category (RMCD rates differ: rental of tangible assets 6% from 1 Jan 2026,
  // most other taxable services 8%, F&B 6%). Every rate is data, flagged "confirm with TSL / accountant".
  tax: { sst_registered: boolean;                    // false => no SST lines at all (many SMEs are below the threshold)
         label: string;                              // "SST"
         rate_bps_by_category: Record<string, number>; // e.g. { equipment: 600, crew: 800, transport: 800 }; 0 = exempt
         default_rate_bps: number;                   // categories not listed (incl. 'surcharge' fallbacks)
         confirm_note: string } | null;              // shown in RulesForm + PDF footnote until confirmed
  deposit: { rate_bps: number; basis: 'subtotal' | 'total'; round_to_sen: number } | null; // 'subtotal' = pre-SST
  multiDay: { categories: string[]; tiers: { min_days: number; bps: number }[] } | null;
  rehearsal: { by_category: Record<string, number> /* bps of day rate, absent = not charged */;
               placement: 'before_show' | 'none' } | null;
  minimum: { subtotal_sen: number; label: string; category: string } | null; // MIN line is taxed as this category
  surcharges: { id: string; label: string; categories: string[]; bps?: number; flat_sen?: number;
    when: { type: 'always' } | { type: 'weekday'; days: number[] /* 0=Sun..6=Sat */ }
        | { type: 'date_range'; from: string; to: string } | { type: 'flag'; flag: string } }[];
  margin: { floor_bps: number } | null;
  overtime: { crew_day_hours: number; ot_item_code: string; ot_cost_per_hour_sen: number } | null;
};

export type QuoteLine = {
  key: string;            // item code | 'REH:<category>' | 'SUR:<rule id>:<category>' | 'MIN'
  kind: 'item' | 'rehearsal' | 'surcharge' | 'minimum';
  item_code: string | null; name: string; category: string;
  unit_type: UnitType | null; unit_label: string | null;
  quantity: number; days: number | null; hours: number | null; pax: number | null;
  size: { width_m: number; height_m: number } | null;
  tier_label: string | null; unit_rate_sen: number;
  gross_sen: number; discount_sen: number; discount_bps: number; amount_sen: number; // amount = gross - discount
  cost_sen: number | null;                      // total cost for the line (null if unknown)
  origin: 'requested' | 'companion' | 'rule';
  spec_line_id: string | null; parent_codes: string[];
  explanation: string; explanation_ms: string;
  components?: { item_code: string; name: string; per_day_sen: number; days: number; bps: number; amount_sen: number }[];
};
export type UnpricedLine = { spec_line_id: string; free_text: string; item_ref: string | null;
  reason: 'UNKNOWN_ITEM' | 'MISSING_QUANTITY' | 'MISSING_SIZE' | 'MISSING_PAX_FOR_TIER' | 'MISSING_HOURS' };
export type Warning = { code: string; severity: 'info' | 'warn' | 'block'; message: string; message_ms: string; data?: Record<string, unknown> };

export type QuoteTotals = {
  subtotal_sen: number; discount_total_sen: number;
  sst_registered: boolean;
  tax_lines: { label: string; rate_bps: number; categories: string[]; taxable_sen: number; tax_sen: number }[]; // one per distinct rate > 0
  taxable_sen: number; tax_sen: number; total_sen: number;   // tax_sen = Σ tax_lines.tax_sen
  deposit_rate_bps: number; deposit_basis: 'subtotal' | 'total' | null; deposit_required_sen: number;
  amount_paid_sen: number; deposit_outstanding_sen: number; balance_due_sen: number;
};
export type QuoteResult = {
  engine_version: string; currency: 'MYR';
  show_dates: string[]; rehearsal_dates: string[]; show_days: number; rehearsal_days: number;
  lines: QuoteLine[]; unpriced: UnpricedLine[]; totals: QuoteTotals; warnings: Warning[];
  gear_list: { code: string; name: string; quantity: number; unit_label: string }[];
  crew_list: { code: string; name: string; quantity: number; show_days: number; rehearsal_days: number }[];
  margin: MarginReport | null; capacity: CapacityReport | null;
  can_approve: boolean;   // false if any unpriced line or any 'block' warning
};
```

### 5.2 Public functions (`lib/engine/index.ts`)

```ts
export const ENGINE_VERSION = '1.0.0';
export function priceQuote(input: { spec: JobSpec; catalogue: Catalogue; rules: RuleSet;
  payments_sen: number[] }): QuoteResult;                         // capacity: null, margin filled
export function selectTier(item: CatalogueItem, basisValue: number): { tier: Tier | null; warning?: Warning };
export function expandCompanions(lines: ResolvedLine[], spec: JobSpec, catalogue: Catalogue): ResolvedLine[];
export function checkCapacity(input: CapacityInput): CapacityReport;
export function diffQuotes(before: QuoteResult, after: QuoteResult): QuoteDiff;
export function evaluateMargin(lines: QuoteLine[], spec: JobSpec, catalogue: Catalogue, rules: RuleSet): MarginReport | null;
export function applyOps(spec: JobSpec, ops: ChangeOp[], catalogue: Catalogue, rules: RuleSet):
  { spec: JobSpec; applied: ChangeOp[]; rejected: { op: ChangeOp; reason: string }[] };
export function findAmbiguities(spec: JobSpec, catalogue: Catalogue, cfg: VerticalConfig, prematches: Prematch[]): Ambiguity[];
// helpers (money.ts)
export function roundHalfUp(numerator: number, denominator: number): number; // integer division, .5 away from zero
export function applyBps(amount_sen: number, bps: number): number;           // roundHalfUp(amount*bps, 10000)
export function formatRM(sen: number): string;                               // 4500000 -> "RM45,000.00"; -150 -> "-RM1.50"
export function formatBps(bps: number): string;                              // 875 -> "8.8%"; 5000 -> "50%"
```
`roundHalfUp(n, d)`: `const q = Math.trunc(n / d); const r = n - q * d; return Math.abs(r) * 2 >= d ? q + Math.sign(n) : q;` (n, d integers, d > 0). `formatBps`: `tenths = roundHalfUp(bps, 10)`; print `tenths/10` with one decimal, drop `.0`.

### 5.3 Pricing algorithm — `priceQuote` step by step

All arithmetic is integer. Multiplication happens before any division. Steps run in this exact order:

1. **Normalise dates.** `show_dates` sorted/unique. `show_days = max(1, show_dates.length)`; if `show_dates` is empty add warning `MISSING_SHOW_DATES` (severity `block` if `'show_dates'` ∈ `required_fields`; pricing still assumes 1 day). If `rules.rehearsal` exists and `spec.rehearsal_dates` is non-empty, `rehearsal_days = rehearsal_dates.length` (dates are filled by `applyOps`, see 5.8).
2. **Resolve requested lines.** For each `spec.lines[i]`: if `item_ref` is null or not in catalogue → `UnpricedLine{reason:'UNKNOWN_ITEM'}`. Else build `ResolvedLine{item, spec_line_id, origin:'requested'}`.
3. **Derive quantity** per resolved line:
   - `unit_label === 'sqm'`: if `size` → `quantity = ceil(round2(width_m × height_m))` (6 × 3.5 → 21); else if `preset_id` → preset size; else if `quantity` → as given; else `UnpricedLine{MISSING_SIZE}`.
   - `per_pax`: `quantity = line.pax ?? line.quantity ?? spec.pax`; if null → `MISSING_PAX_FOR_TIER` (reason name reused).
   - `flat`: `quantity = line.quantity ?? 1`.
   - `per_day` / `per_unit` / `per_hour`: `quantity = line.quantity`; null → if `is_package` then 1, else `MISSING_QUANTITY`.
   - `per_hour`: also needs `hours = line.hours`; null → `MISSING_HOURS`.
4. **Expand companions** (`companions.ts`). For each resolved line (in spec order) and each companion `c` of its item:
   - `per_job`: contribution `c.qty ?? 1`; `per_unit`: `(c.qty ?? 1) × parent.quantity`; `per_pax`: `ceil(pax / c.ratio)` where `pax = spec.pax` (skip with warning if null).
   - Merge by `code`: `qty = max(max(per_job contributions), sum(per_unit contributions), max(per_pax contributions))`. `parent_codes` collects parents.
   - If the spec already contains a **requested** line with that code, the requested line wins and no companion line is emitted.
   - Companions are **never stored in the spec**; they are re-derived on every pricing (so removing follow-spots removes their operators automatically). Companions do not chain (a companion's own companions are ignored) — keeps it predictable.
   - Companion `days = show_days`.
5. **Tier selection** (`selectTier`). If `tier_basis` is null → `rate = item.rate_sen`. Else basis value: `quantity` → line quantity; `pax` → `line.pax ?? spec.pax` (same precedence as step 3; null → `MISSING_PAX_FOR_TIER`, unpriced); `days` → line days. Pick the tier with `min ≤ v ≤ (max ?? ∞)`. If `v` is below the first tier's `min`, use the first tier and add warning `BELOW_TIER_MIN` (info); if above the last tier's `max`, use the last tier and add `ABOVE_TIER_MAX` (warn: "1 package may not cover 6,000 pax"). Tiers are whole-quantity (not marginal): 21 sqm all at tier B.
6. **Line gross amount** (`days = line.days ?? show_days`):
   - `per_day`: `quantity × rate × days`
   - `per_unit`: `quantity × rate`
   - `per_pax`: `quantity(pax) × rate`
   - `flat`: `quantity × rate` (quantity usually 1)
   - `per_hour`: `quantity × hours × rate` (hours may be fractional in 0.5 steps → `roundHalfUp(quantity × hours × 2 × rate, 2)`)
   - `cost_sen` = same formula with tier/item `cost_sen` (null if unknown).
7. **Multi-day discount** (`rules.multiDay`): for item lines with `unit_type === 'per_day'` and `category ∈ multiDay.categories`, pick the highest tier with `min_days ≤ days` (line days, show days only — rehearsal days never count). `discount_sen = applyBps(gross_sen, bps)`; `amount_sen = gross_sen − discount_sen`.
8. **Rehearsal days** (`rules.rehearsal`, only if `rehearsal_days > 0`): for each category `cat` with `bps = by_category[cat]` defined, collect item lines where `unit_type ∈ {per_day, per_hour}`, `item.rehearsal_applicable`, and `category === cat`. For each such line: `per_day_sen = quantity × unit_rate` (pre-discount; per_hour uses `quantity × hours × rate`), `component = applyBps(per_day_sen × rehearsal_days, bps)`. Emit one aggregate line per category: `key = 'REH:' + cat`, `amount_sen = Σ components`, `components[]` filled. Categories absent from `by_category` are not charged for rehearsal.
9. **Surcharges** (in rule priority order): `when` is evaluated against the spec (`weekday`: any show date's weekday ∈ days; `date_range`: any show date within; `flag`: `spec.flags[flag] === true`). For each category `c` in the rule's `categories` (in order) with base > 0, where base = Σ `amount_sen` of **item** lines in category `c` (rehearsal lines excluded): amount = `applyBps(base, bps)` (or `flat_sen`, emitted once on the first category). One line per category: `key = 'SUR:' + id + ':' + c`, `category = c` (so it is taxed at that category's SST rate).
10. **Minimum charge**: `pre = Σ amount_sen` of all lines so far. If `pre < minimum.subtotal_sen` → line `key='MIN'`, `category = minimum.category`, amount `minimum − pre`, warning `MIN_CHARGE_APPLIED` (info).
11. **Subtotal** `= Σ amount_sen` (all lines). `discount_total_sen = Σ discount_sen`.
12. **Tax (SST)**: if `rules.tax` is null or `sst_registered === false` → `tax_lines = []`, `taxable_sen = 0`, `tax_sen = 0`. Otherwise every line's rate = `rate_bps_by_category[line.category] ?? default_rate_bps` (rehearsal, surcharge and MIN lines carry a real category, so they follow it). Group lines by rate; for each rate `r > 0` (ascending): `taxable_r = Σ amount_sen`, `tax_r = applyBps(taxable_r, r)` — rounded **once per rate group**, never per line. `tax_sen = Σ tax_r`; `taxable_sen = Σ taxable_r`. Label per group: `"SST {formatBps(r)} ({catalogue.categoryLabels of the group's categories, in categoryOrder, joined with ' & '})"`, e.g. `"SST 6% (Equipment)"`, `"SST 8% (Crew & Transport)"`.
13. **Total** `= subtotal + tax`.
14. **Deposit required** `= roundTo(applyBps(basis === 'subtotal' ? subtotal : total, rate_bps), round_to_sen)` where `roundTo(x, u) = roundHalfUp(x, u) × u`.
15. **Amount paid** `= Σ payments_sen`. **Deposit outstanding** `= max(0, deposit_required − paid)`. **Balance due** `= total − paid` (if < 0 → warning `OVERPAID`).
16. **Ordering** of `lines`: by `categoryOrder[category]`, then kind (`item` < `rehearsal` < `surcharge` < `minimum`), then `item.sort_order`, then `code`.
17. **Gear list** = item lines in `gearCategories` (code, name, quantity, unit). **Crew list** = item lines in `crewCategories` with `show_days` and `rehearsal_days` (0 if role not rehearsal-applicable).
18. **Margin** = `evaluateMargin(...)` (5.7). **can_approve** = `unpriced.length === 0 && !warnings.some(w => w.severity === 'block')`.

**Rounding rules (summary):** integer sen everywhere; only percentage steps round, using half-up-away-from-zero, once per component (discount per line, rehearsal per component, surcharge per rule per category, tax once per rate group, deposit once). Display only via `formatRM`. No floats ever reach the DB.

### 5.4 "Why this price" explanations (`explain.ts`)

Templates (EN; BM equivalent in `explanation_ms`). `RM` values via `formatRM`, quantities with thousands separators.

| Case | Template | Example |
|---|---|---|
| per_day | `{qty} × {name} × {days} day(s) @ {rate}/day` + tier suffix | `12 × Moving head × 1 day @ RM350.00/day` |
| per_day sqm with size | `{name} {w}m × {h}m = {qty} sqm × {days} day(s) @ {rate}/sqm/day (tier {L}: {min}–{max} sqm)` | `LED wall P4.8 6m × 3.5m = 21 sqm × 1 day @ RM150.00/sqm/day (tier B: 21–50 sqm)` |
| pax-tier package | `{name}, tier {L} for {pax} pax ({min}–{max}) × {days} day(s) @ {rate}/day` | `Line array sound package, tier C for 1,500 pax (801–2,000) × 1 day @ RM12,000.00/day` |
| per_pax | `{pax} pax × {name} @ {rate}/pax (tier {L}: {min}–{max} pax)` | `300 pax × Nasi Minyak Set A @ RM16.50/pax (tier B: 300–599 pax)` |
| flat | `{name}, flat per job` | `Truss & rigging package, flat per job` |
| per_hour | `{qty} × {hours} h × {name} @ {rate}/h` | `8 × 3 h × Crew overtime @ RM60.00/h` |
| companion suffix | ` — added with {parent names}` | `… — added with Follow-spot` |
| multi-day suffix | ` − {bps} multi-day discount ({days} days) = {amount}` | `… − 15% multi-day discount (3 days) = RM1,530.00` |
| rehearsal | `Rehearsal {cat}: {n} day(s) × {bps} of {per_day_total}/day` | `Rehearsal equipment: 2 days × 50% of RM28,300.00/day` |
| surcharge | `{label}: {bps} of {category} {base}` | `Weekend surcharge: 5% of food RM5,400.00` |
| minimum | `Minimum charge {min}; job value {pre}` | `Minimum charge RM1,500.00; job value RM800.00` |

### 5.5 Capacity / clash check (`capacity.ts`)

```ts
export type CapacityInput = {
  result: QuoteResult;                      // priced lines (demand derived from item lines)
  catalogue: Catalogue;
  inventory: { code: string; name: string; unit_label: string; quantity_owned: number;
               subrent_cost_sen: number | null; subrent_label: string | null; tight_threshold_bps: number }[];
  allocations: { inventory_code: string; quantity: number; start_date: string; end_date: string;
                 booking_label: string; status: 'tentative' | 'confirmed' }[]; // EXCLUDING this job's own booking
};
export type CapacityRow = {
  inventory_code: string; name: string; date: string; owned: number;
  allocated_confirmed: number; allocated_tentative: number; needed: number;
  available: number;           // owned - allocated_confirmed - allocated_tentative
  shortfall: number;           // max(0, needed - available)
  status: 'ok' | 'tight' | 'tentative_conflict' | 'clash';
  blocking_bookings: string[];
};
export type CapacityReport = {
  rows: CapacityRow[];         // only rows with needed > 0
  items: { inventory_code: string; name: string; worst_status: CapacityRow['status']; max_shortfall: number;
           dates_short: string[]; subrent: { quantity: number; unit_cost_sen: number; total_cost_sen: number; supplier_label: string } | null;
           message: string; message_ms: string }[];
  has_clash: boolean;
};
```
Algorithm:
1. **Demand per inventory item per date.** For each item line and each `inventory` link of its rate item: per-unit demand = `basis === 'quantity' ? quantity × qty_per : basis === 'pax' ? pax × qty_per : qty_per`. Dates = `show_dates` (or line-specific days: the first `days` show dates). If the line's item is `rehearsal_applicable` **and** its category has a rehearsal bps (charged or not, gear is still on site), add the same demand on each `rehearsal_date`. Sum demands per `(inventory_code, date)`.
2. **Supply.** For each `(code, date)`: `allocated_* = Σ allocation.quantity` where `start_date ≤ date ≤ end_date` (inclusive overlap), split by booking status; `released` bookings are excluded upstream.
3. `available = owned − confirmed − tentative`; `shortfall = max(0, needed − available)`.
4. **Status:** `clash` if `needed > owned − confirmed`; else `tentative_conflict` if `shortfall > 0` (only tentative holds cause it); else `tight` if `available − needed < ceil(owned × tight_threshold_bps / 10000)` or `available − needed === 0`; else `ok`.
5. **Per item roll-up:** `max_shortfall = max(shortfall over dates)`; `dates_short` = dates with shortfall > 0. **Sub-rental suggestion** if `max_shortfall > 0` and `subrent_cost_sen != null`: `quantity = max_shortfall`, `total_cost_sen = Σ_dates shortfall_d × subrent_cost_sen`.
6. **Message** template: `"This job needs {needed} × {name}; {allocated} of {owned} are booked ({booking labels}) on {date}, so only {available} are free. Sub-rent {shortfall}? Est. cost {total}."` BM: `"Job ini perlukan {needed} × {name}; {allocated} daripada {owned} sudah ditempah ({labels}) pada {date}, tinggal {available}. Sewa luar {shortfall}? Anggaran kos {total}."`
   If `subrent` is null the last sentence becomes `"No sub-rental source set."` / `"Tiada sumber sewa luar."`; if the shortfall is caused only by tentative holds, it becomes `"Shortfall is from tentative holds ({labels}); confirm or release them."`
7. Capacity never blocks approval; `clash` adds a `warn` warning `CAPACITY_CLASH` and a Telegram/web button "Draft sub-rental request".

Persisting bookings: on **approve**, upsert a `bookings` row for the job (`status='tentative'`) and replace its `allocations` with the version's demand (one allocation per `(inventory_item, contiguous date run)`). When recorded payments ≥ `deposit_required_sen`, set `status='confirmed'`. When a job is cancelled, set `released`.

### 5.6 Diff (`diff.ts`)

```ts
export type LineDelta = { key: string; name: string; before: QuoteLine | null; after: QuoteLine | null;
  change: 'added' | 'removed' | 'changed';
  fields: ('quantity'|'days'|'hours'|'pax'|'unit_rate_sen'|'tier_label'|'amount_sen'|'discount_sen')[];
  amount_delta_sen: number };
export type QuoteDiff = {
  lines: LineDelta[];                  // ordered: removed, changed, added (each in after/before line order)
  unchanged_count: number;
  totals: Record<keyof QuoteTotals & `${string}_sen`, { before: number; after: number; delta: number }>;
  dates: { show_before: string[]; show_after: string[]; rehearsal_before: string[]; rehearsal_after: string[] };
  gear: { code: string; name: string; before: number; after: number; delta: number }[];   // only delta ≠ 0
  crew: { code: string; name: string; before_person_days: number; after_person_days: number; delta: number }[];
  capacity_new_clashes: string[];      // inventory codes clashing in after but not before
  summary: string; summary_ms: string; // "−4 Follow-spot, +2 rehearsal days, +1 3-ton lorry; balance due +RM37,390.00"
};
```
Algorithm: index both line arrays by `key`. Key only in after → `added`; only in before → `removed`; in both → compare listed fields; any difference → `changed`, else unchanged. `amount_delta = (after?.amount ?? 0) − (before?.amount ?? 0)`. Totals: every `*_sen` field of `QuoteTotals`, `delta = after − before`. Gear: compare gear lists by code (quantity). Crew: person-days = `quantity × (show_days + rehearsal_days)`. Summary: up to 4 most significant (by |amount_delta|) line phrases + rehearsal day change + balance delta. Diff is computed against **the last approved version** by default (`?from=` overrides), so the owner sees what the client already agreed to versus now.

### 5.7 Margin guardrail (`margin.ts`)

```ts
export type MarginReport = { revenue_sen: number; cost_sen: number; margin_bps: number; floor_bps: number;
  covered_revenue_bps: number;        // share of revenue whose cost is known
  uncharged_ot: { crew_hours: number; est_cost_sen: number; suggested_price_sen: number } | null;
  below_floor: boolean; message: string | null; message_ms: string | null };
```
1. Lines with `cost_sen === null` are excluded from both revenue and cost; rehearsal component cost = component amount × (item cost/rate) computed as `roundHalfUp(component_amount × item_cost, item_rate)`; surcharge/MIN lines count as revenue with zero cost.
2. **Uncharged overtime:** if `rules.overtime` and `spec.hours_per_day > crew_day_hours` and there is no line with code `ot_item_code`: `crew_hours = Σ(quantity of ot_eligible crew lines) × (hours_per_day − crew_day_hours) × show_days`; `est_cost = crew_hours × ot_cost_per_hour_sen` (added to cost); `suggested_price = crew_hours × rate(ot_item)`.
3. `margin_bps = roundHalfUp((revenue − cost) × 10000, revenue)` (0 if revenue 0).
4. `below_floor = margin_bps < floor_bps`. Message: `"This quote's margin is {formatBps(margin)}, below your usual {formatBps(floor)}."` + (if OT) `" Crew overtime isn't charged ({crew_hours} crew-hours, about {suggested})."` Warning code `MARGIN_BELOW_FLOOR` severity `warn`; `OVERTIME_NOT_CHARGED` severity `warn`. Never blocks approval.

### 5.8 `applyOps` semantics

- `add_line`: assign `id = 'l' + next_line_seq++`, `origin='change'`. If a requested line with the same `item_ref` exists and the op has a quantity → convert to `update_line` adding quantities? **No**: reject with reason `DUPLICATE_ITEM` and let the extractor use `update_line` (validated by prompt; the converter in `ai/change.ts` rewrites add→update when quantity semantics say "tambah lagi 2" = +2 → `update_line quantity = old + 2`).
- `remove_line` by `item_ref` removes all requested lines with that code. Removing an item that exists only as a companion → rejected `COMPANION_ONLY` (UI explains it follows its parent).
- `set_rehearsal{count, dates:null}` with placement `before_show`: dates = the `count` days immediately before the first show date (`addDays(first, -count) … addDays(first, -1)`); assumption text appended: `"Rehearsal on {d1}–{dn} (days before show)"`, dates formatted `D–D Mon YYYY` when in the same month (`"Rehearsal on 12–13 Dec 2026 (days before show)"`), else `D Mon–D Mon YYYY`; a single day is `D Mon YYYY`. With explicit dates → used as-is (validated disjoint from show dates).
- `set_show_dates`: replaces show dates; if rehearsal dates were auto-placed (assumption present), they are re-placed relative to the new first date.
- Ops are applied in array order; invalid ops are collected in `rejected` and surfaced as warnings in the brain view.

### 5.9 Deterministic ambiguity detection (`ambiguities.ts`)

```ts
export type Ambiguity = { code: 'JOB_TARGET_UNCLEAR' | 'MISSING_SHOW_DATES' | 'MISSING_PAX' | 'MISSING_SIZE'
  | 'ITEM_AMBIGUOUS' | 'UNKNOWN_ITEM' | 'MISSING_QUANTITY' | 'LOW_FIELD_CONFIDENCE' | 'MISSING_VENUE';
  field_path: string; priority: number; blocking: boolean;
  candidate_options: { id: string; label: string; ops: ChangeOp[] }[] };   // code-built, 2–4 (+ "other" handled by free text)
```
Priority (lowest number asked first): 1 `JOB_TARGET_UNCLEAR` (options: 3 most recent open jobs + "New job"); 2 `MISSING_SHOW_DATES` (options: parsed candidate dates if any, else none → free text only, rendered with a date picker on web); 3 `MISSING_PAX` when a pax-tiered item or per_pax line exists (options: tier boundaries, e.g. "Up to 300", "301–800", "801–2,000", "2,001–5,000" → `set_pax` with the tier's max); 4 `MISSING_SIZE` (options: item presets → `update_line{preset_id,size}`); 5 `ITEM_AMBIGUOUS` (line confidence < `min_line_confidence` or prematch top-2 within 0.1: options top 3 candidates → `update_line{item_ref}` + "Skip this item" → `remove_line`); 6 `UNKNOWN_ITEM` (options: top 2 alias candidates + "Not something we offer — skip"); 7 `MISSING_QUANTITY` (options from `presets[].quantity` or `[2,4,8,12]` filtered by inventory owned); 8 `LOW_FIELD_CONFIDENCE`; 9 `MISSING_VENUE` (non-blocking unless required). Only the **first** ambiguity becomes a question; after the answer the engine re-runs (no new LLM extraction) and asks the next, up to `max_questions_per_run`; remaining non-blocking ones become `assumptions`.

### 5.10 Unit tests (Vitest) — fixtures mirror the seed (§10)

Fixture `demoAV` = Demo AV Co catalogue + rules + inventory + bookings exactly as in §10.1; `demoDapur` per §10.2. Unless stated, `payments_sen = []`.

**SST in these tests** (demo values, §10): Demo AV Co is SST-registered with `equipment 600 bps` (rental of tangible assets, 6% since 1 Jan 2026), `crew 800`, `transport 800` (default 800). Demo Dapur is SST-registered at 600 bps for every category (F&B). Tax is rounded once per rate group (§5.3 step 12). Deposit for Demo AV Co is 50% of the **pre-SST subtotal**, so it does not move when SST rates change.

**Fixture spec `MITEC_V1`** (what extraction of sample s1 + the LED answer produces):
`title "MITEC dinner, 1,500 pax"`, `show_dates ["2026-12-14"]`, `rehearsal_dates []`, `pax 1500`, `hours_per_day null`, `flags {}`, lines:
`l1 SND-LA-PKG qty null` · `l2 MIC-WL-HH qty 6` · `l3 MIC-WL-LAP qty 2` · `l4 LED-P48 size 6×3.5` · `l5 LX-MH qty 12` · `l6 LX-FS qty 4`.

**T1 — RM45,000 package (v1).** `priceQuote({spec: MITEC_V1, payments_sen: []})`. Expected lines (key → qty × rate × days = amount, origin):

| key | calc | amount | origin |
|---|---|---|---|
| SND-LA-PKG | 1 × 1,200,000 (tier C, pax 1,500) × 1 | 1,200,000 | requested |
| MIC-WL-HH | 6 × 15,000 × 1 | 90,000 | requested |
| MIC-WL-LAP | 2 × 15,000 × 1 | 30,000 | requested |
| RF-COORD | flat 1 × 50,000 | 50,000 | companion (HH, LAP) |
| CON-AUD | 1 × 180,000 × 1 | 180,000 | companion (LA) |
| PWR-GEN | 1 × 310,000 × 1 | 310,000 | companion (LA) |
| LED-P48 | 21 sqm × 15,000 (tier B) × 1 | 315,000 | requested |
| VID-PROC | 1 × 135,000 × 1 | 135,000 | companion (LED) |
| LX-MH | 12 × 35,000 × 1 | 420,000 | requested |
| LX-FS | 4 × 60,000 × 1 | 240,000 | requested |
| CON-LX | 1 × 150,000 × 1 | 150,000 | companion (MH) |
| RIG-TRUSS | flat 1 × 380,000 | 380,000 | companion (MH) |
| CRW-AUDIO | 2 × 80,000 × 1 | 160,000 | companion (LA) |
| CRW-LX | 2 × 70,000 × 1 | 140,000 | companion (MH) |
| CRW-FS | 4 × 30,000 × 1 | 120,000 | companion (FS, per_unit) |
| CRW-LED | 2 × 60,000 × 1 | 120,000 | companion (LED) |
| CRW-HAND | 8 × 25,000 × 1 | 200,000 | companion (LA) |
| CRW-CHIEF | 1 × 60,000 × 1 | 60,000 | companion (LA) |
| TRN-5T | flat 1 × 200,000 | 200,000 | companion (LA) |

Expect: equipment Σ 3,500,000; crew Σ 800,000; transport 200,000; `subtotal_sen 4500000`.
SST: `tax_lines = [{label:'SST 6% (Equipment)', rate_bps:600, taxable_sen:3500000, tax_sen:210000}, {label:'SST 8% (Crew & Transport)', rate_bps:800, taxable_sen:1000000, tax_sen:80000}]` — arithmetic: 3,500,000 × 600 / 10,000 = 210,000; (800,000 + 200,000) × 800 / 10,000 = 80,000; `tax_sen 290000` (RM2,900.00), `taxable_sen 4500000`.
`total_sen 4790000` (4,500,000 + 290,000 = RM47,900.00), `deposit_required_sen 2250000` (5000 bps × 4,500,000 pre-SST subtotal = RM22,500.00), `amount_paid_sen 0`, `balance_due_sen 4790000`, `unpriced []`, `can_approve true`, `margin.margin_bps 7193` (revenue 4,500,000, known cost 1,263,000), `margin.below_floor false`. LED explanation === `"LED wall P4.8 6m × 3.5m = 21 sqm × 1 day @ RM150.00/sqm/day (tier B: 21–50 sqm)"`.
With `payments_sen [2250000]`: `amount_paid 2250000`, `deposit_outstanding 0`, `balance_due 2540000` (4,790,000 − 2,250,000 = RM25,400.00).

**T2 — LED tier cliff.** Only line `LED-P48 qty 20`, 1 day → tier A, 20 × 18,000 = 360,000 (+ VID-PROC 135,000, CRW-LED 2 × 60,000). Same with `size 6×3.5` → tier B 315,000. Assert `selectTier(LED-P48, 51).tier.label === 'C'` (13,000), `selectTier(LED-P48, 0)` → tier A + `BELOW_TIER_MIN`.

**T3 — pax tier for package.** `selectTier(SND-LA-PKG, 1500)` → C (1,200,000); `2500` → D (1,800,000); `300` → A; `301` → B. Spec with `SND-LA-PKG` and `pax null` → `unpriced[0].reason === 'MISSING_PAX_FOR_TIER'`, `can_approve false`, and `findAmbiguities` first item code `MISSING_PAX` with 4 options.

**T4 — companions merge and suppression.** Spec: `MIC-WL-HH 2`, `MIC-WL-LAP 1`, 1 day → exactly one `RF-COORD` line (qty 1, parents `['MIC-WL-HH','MIC-WL-LAP']`). Spec with `LX-FS 4` and an explicit requested `CRW-FS 2` → `CRW-FS` qty 2, origin `requested` (explicit wins).

**T5 — change order v2 (the PRD story).** `applyOps(MITEC_V1, [remove_line{item_ref:'LX-FS'}, set_rehearsal{count:2, dates:null}, add_line{item_ref:'TRN-3T', quantity:1, free_text:'3-ton lorry on standby'}])` → `rehearsal_dates ["2026-12-12","2026-12-13"]`, assumption `"Rehearsal on 12–13 Dec 2026 (days before show)"`. Then `priceQuote({spec: v2, payments_sen: [2250000]})`:
- `LX-FS` and `CRW-FS` gone; `TRN-3T` 1 × 80,000 × 1 day = 80,000 (category transport: no rehearsal charge).
- `REH:equipment` = 50% × 2 days of per-day equipment: SND-LA-PKG 1,200,000 + HH 90,000 + LAP 30,000 + CON-AUD 180,000 + PWR-GEN 310,000 + LED 315,000 + VID-PROC 135,000 + LX-MH 420,000 + CON-LX 150,000 = 2,830,000/day → **2,830,000** (RF-COORD, RIG-TRUSS are flat → excluded).
- `REH:crew` = 100% × 2 days of CRW-AUDIO 160,000 + CRW-LX 140,000 + CRW-LED 120,000 + CRW-CHIEF 60,000 = 480,000/day → **960,000** (CRW-HAND `rehearsal_applicable=false`).
- Show-day lines: 4,500,000 − 240,000 − 120,000 + 80,000 = 4,220,000.
- By category: equipment = 3,500,000 − 240,000 (LX-FS) + 2,830,000 (REH:equipment) = 6,090,000; crew = 800,000 − 120,000 (CRW-FS) + 960,000 (REH:crew) = 1,640,000; transport = 200,000 + 80,000 = 280,000. Check: 6,090,000 + 1,640,000 + 280,000 = 8,010,000.
- SST: 6,090,000 × 6% = 365,400; (1,640,000 + 280,000) = 1,920,000 × 8% = 153,600; `tax 519000`.
- `subtotal 8010000`, `tax 519000`, `total 8529000` (8,010,000 + 519,000), `deposit_required 4005000` (50% × 8,010,000), `amount_paid 2250000`, `deposit_outstanding 1755000` (4,005,000 − 2,250,000), **`balance_due 6279000`** (8,529,000 − 2,250,000 = RM62,790.00).

**T6 — diff v1 → v2.** `diffQuotes(T1 result with payment, T5 result)`:
- removed: `LX-FS` (−240,000), `CRW-FS` (−120,000); added: `TRN-3T` (+80,000), `REH:equipment` (+2,830,000), `REH:crew` (+960,000); changed: none; `unchanged_count 17`.
- totals: subtotal 4,500,000 → 8,010,000 (+3,510,000); taxable 4,500,000 → 8,010,000 (+3,510,000); tax 290,000 → 519,000 (+229,000); total 4,790,000 → 8,529,000 (+3,739,000); deposit_required 2,250,000 → 4,005,000 (+1,755,000); amount_paid 2,250,000 → 2,250,000 (0); deposit_outstanding 0 → 1,755,000 (+1,755,000); balance_due 2,540,000 → 6,279,000 (+3,739,000). Reconciliation: Σ line deltas = −240,000 − 120,000 + 80,000 + 2,830,000 + 960,000 = +3,510,000 = subtotal delta; + tax delta 229,000 = +3,739,000 = total delta.
- gear: `LX-FS 4 → 0`, `TRN-3T 0 → 1`; crew person-days: `CRW-FS 4 → 0`; `CRW-AUDIO 2 → 6`; `CRW-LX 2 → 6`; `CRW-LED 2 → 6`; `CRW-CHIEF 1 → 3`.
- dates: rehearsal `[] → ["2026-12-12","2026-12-13"]`.
- `summary` contains `"−4 Follow-spot"`, `"+2 rehearsal days"`, `"+1 3-ton lorry"` and `"balance due +RM37,390.00"`.

**T7 — multi-day discount.** Lines `LX-WASH qty 10`, `CRW-AUDIO qty 1`; `show_dates ["2027-01-08","2027-01-09","2027-01-10"]`. LX-WASH gross 10 × 6,000 × 3 = 180,000, 15% discount 27,000 → 153,000; CRW-AUDIO 1 × 80,000 × 3 = 240,000 (crew: no discount). `subtotal 393000`, `discount_total 27000`, SST: equipment 153,000 × 6% = 9,180 + crew 240,000 × 8% = 19,200 → `tax 28380`, `total 421380` (393,000 + 28,380), `deposit_required 196500` (50% × 393,000). With 2 show days: wash 120,000 − 12,000 = 108,000, crew 160,000, subtotal 268,000.

**T8 — minimum charge + companion.** `MIC-WL-HH qty 2`, 1 day: HH 30,000 + RF-COORD 50,000 = 80,000 → `MIN` line 70,000 (category `equipment` per the minimum rule), `subtotal 150000`, all equipment → `tax 9000` (150,000 × 6%), `total 159000`, warning `MIN_CHARGE_APPLIED`.

**T9 — per_hour.** `CRW-AUDIO qty 1` (1 day) = 80,000 + `CRW-OT qty 8 hours 3` = 8 × 3 × 6,000 = 144,000 → `subtotal 224000`; all crew → `tax 17920` (224,000 × 8%, unchanged), `total 241920`. Explanation of OT line `"8 × 3 h × Crew overtime @ RM60.00/h"`.

**T10 — clash: 12 of 16 moving lights.** Take `MITEC_V1`, `applyOps([set_show_dates ["2026-12-19"]])`, price, then `checkCapacity` with demoAV allocations (excluding own job). Expect row `LX-MH 2026-12-19`: owned 16, allocated_confirmed 12 (`KLCC corporate gala (Client K)`), needed 12, available 4, shortfall 8, status `clash`. Item roll-up: `subrent {quantity 8, unit_cost_sen 18000, total_cost_sen 144000, supplier_label 'Partner rental (KL)'}`; message === `"This job needs 12 × Moving head; 12 of 16 are booked (KLCC corporate gala (Client K)) on 19 Dec 2026, so only 4 are free. Sub-rent 8? Est. cost RM1,440.00."` Other rows on 19 Dec: `LA-SYS` (1 + 1 of 2), `LX-FS` (4 of 4), `CON-LX` (1 + 1 of 2), `TRUCK-5T` (1 of 1) → `tight`; `MIC-HH` (8 + 6 of 16, spare 2 = threshold 2 → not below) → `ok`; `LED-P48` (21 + 21 of 48) → `ok`; `has_clash true`; only one item (`LX-MH`) with `subrent`.

**T11 — no clash on original date, tight during rehearsal.** v2 spec (T5) on 14 Dec with rehearsal 12–13 Dec: `LX-MH` on 12 & 13 Dec: allocated 4 (`Shah Alam wedding (Client W)`), needed 12, available 12 → shortfall 0, status `tight` (spare 0). `CON-AUD` on 12–13: allocated 1, needed 1, owned 2 → `tight`. `LED-P48`, `MIC-HH`, `LA-SYS`, `VID-PROC`, `CON-LX`, `TRUSS-SET` on 12–13 → `ok`. On 14 Dec only the single vehicles `TRUCK-5T` and `LORRY-3T` are `tight` (1 of 1); everything else `ok`; `has_clash false`. (Transport has no rehearsal rate, so vehicles have no demand on rehearsal days.)

**T12 — caterer 300 pax (v1).** demoDapur; spec `KENDURI_V1`: `show_dates ["2026-12-26"]` (Saturday), `pax 300`, lines `DP-NM-A` (qty null), `DP-AIR` (qty null), `DP-KHEMAH` qty 1. Lines: DP-NM-A 300 × 1,650 (tier B) = 495,000; DP-AIR 300 × 150 = 45,000; DP-SERVER companion ceil(300/50)=6 × 12,000 = 72,000; DP-KHEMAH 85,000; DP-DELIVERY companion flat 15,000; `SUR:weekend:food` 5% × food 540,000 = 27,000. `subtotal 739000` (495,000 + 45,000 + 72,000 + 85,000 + 15,000 + 27,000). Every Demo Dapur category is 600 bps, so one rate group: `tax_lines [{label:'SST 6% (Food & Service & Rental & Delivery)', taxable_sen:739000, tax_sen:44340}]` (739,000 × 6% = 44,340 — unchanged by the per-category model), `total 783340`, `deposit_required 235002` (30% × 783,340 = 235,002, basis `total`), `balance_due 783340`.

**T13 — caterer change 300 → 350 pax.** `applyOps(KENDURI_V1, [set_pax 350])`, payments `[235002]`: DP-NM-A 350 × 1,650 = 577,500; DP-AIR 52,500; DP-SERVER 7 × 12,000 = 84,000; DP-KHEMAH 85,000; DP-DELIVERY 15,000; `SUR:weekend:food` 5% × (577,500 + 52,500 = 630,000) = 31,500. `subtotal 845500` (577,500 + 52,500 + 84,000 + 85,000 + 15,000 + 31,500), `tax 50730` (845,500 × 6%), `total 896230`, `deposit_required 268869` (30% × 896,230 = 268,869), `amount_paid 235002`, `deposit_outstanding 33867` (268,869 − 235,002), `balance_due 661228` (896,230 − 235,002). Diff vs v1 (with same payment): changed `DP-NM-A` (+82,500), `DP-AIR` (+7,500), `DP-SERVER` qty 6→7 (+12,000), `SUR:weekend:food` (+4,500) — Σ = +106,500 = subtotal delta; totals: tax +6,390 (50,730 − 44,340), total +112,890, balance_due 548,338 → 661,228 (+112,890). Capacity: `DP-KITCHEN` on 2026-12-26 owned 600, allocated 200 (`Majlis perkahwinan (Client P)`), needed 350 → available 400, spare 50 < 60 (10%) → `tight`; at 450 pax → `clash`, shortfall 50, `subrent null` → message ends `"No sub-rental source set."`.

**T14 — margin guardrail + uncharged overtime.** demoAV; `CRW-AUDIO qty 2`, 1 day, `hours_per_day 14`, no `CRW-OT`. Revenue 160,000 (cost 2 × 55,000 = 110,000); uncharged OT = 2 crew × (14 − 10) h × 1 day = 8 crew-hours, est cost 8 × 4,500 = 36,000, suggested price 8 × 6,000 = 48,000. Margin = (160,000 − 146,000) × 10000 / 160,000 = **875 bps** → `formatBps(875) === "8.8%"`, `below_floor true` (floor 2500). Message === `"This quote's margin is 8.8%, below your usual 25%. Crew overtime isn't charged (8 crew-hours, about RM480.00)."`

**T15 — rounding.** `applyBps(25, 600) === 2` (1.5 → 2); `applyBps(12345, 800) === 988` (987.6); `applyBps(783340, 3000) === 235002`; `applyBps(-25, 600) === -2`; `roundHalfUp(7, 2) === 4`; `formatRM(4500000) === "RM45,000.00"`; `formatRM(-150) === "-RM1.50"`; `formatBps(5000) === "50%"`.

**T16 — unknown item blocks approval.** MITEC_V1 plus `l7 {item_ref: null, free_text: 'smoke machine besar', quantity: 2}` → `unpriced [{spec_line_id:'l7', reason:'UNKNOWN_ITEM'}]`, totals identical to T1, `can_approve false`. `findAmbiguities` → first `UNKNOWN_ITEM` (since T1 fields complete) with options including `"Hazer (LX-HAZE)"` (alias "smoke machine") and `"Not something we offer — skip"`.

**T17 — date move re-places auto rehearsal.** v2 spec (T5) + `set_show_dates ["2026-12-19"]` → `rehearsal_dates ["2026-12-17","2026-12-18"]` (Thu–Fri before Sat 19 Dec); total unchanged (8,529,000 before payments; AV has no weekday surcharge); capacity: `LX-MH` clash on 19 Dec only.

**T18 — diff unchanged.** `diffQuotes(r, r)` → `lines []`, all deltas 0, `summary "No changes"`.

**T19 — not SST-registered.** demoAV rules with `tax.sst_registered = false`, spec `MITEC_V1`: `sst_registered false`, `tax_lines []`, `taxable_sen 0`, `tax_sen 0`, `total_sen 4500000` (= subtotal), `deposit_required_sen 2250000`, `balance_due_sen 4500000`; PDF/Telegram show no SST row. Same with `rules.tax = null` → identical.

**T20 — per-rate-group rounding.** Lines: equipment amount 25 sen, crew amount 25 sen (synthetic catalogue): equipment group 25 × 6% = 1.5 → 2; crew group 25 × 8% = 2.0 → 2; `tax_sen 4` (not `applyBps(50, …)` on a blended rate). A category with rate 0 (`rate_bps_by_category: {crew: 0}`) yields no tax line for it and its amount is excluded from `taxable_sen`.

Coverage gate: `vitest --coverage` with `lib/engine/**` thresholds 100% lines/branches/functions.


---

## 6. AI layer (`lib/ai`)

### 6.1 Provider interface (`lib/ai/provider.ts`)

```ts
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type CompleteOpts = { temperature?: number; maxTokens?: number; json?: boolean; timeoutMs?: number;
  purpose: 'extract' | 'change' | 'question' | 'reply' | 'ratecard_import' };
export type TranscribeResult = { text: string; language: 'ms' | 'en' | 'mixed' | null;
  segments: { start_s: number; end_s: number; text: string }[]; provider: string; duration_s: number | null };

export interface AIProvider {
  readonly name: string;                              // 'ilmu' | 'openai_compat' | 'mock'
  readonly capabilities: { asr: boolean; vision: boolean; jsonMode: boolean; acceptsAudio: string[] };
  transcribe(audio: Uint8Array, mime: string, opts?: { languageHint?: 'ms' | 'en' | 'auto' }): Promise<TranscribeResult>;
  complete(messages: ChatMessage[], opts: CompleteOpts): Promise<{ text: string; usage?: { in: number; out: number } }>;
  completeVision?(messages: ChatMessage[], image: { bytes: Uint8Array; mime: string }, opts: CompleteOpts): Promise<{ text: string }>;
}

export function getLLM(): AIProvider;   // env AI_PROVIDER = ilmu | openai_compat | mock   (default ilmu; model ILMU_LLM_MODEL=ilmu-mini-v3.3)
export function getASR(): AIProvider;   // env ASR_PROVIDER = ilmu | openai_compat | mock  (default ilmu; model ILMU_ASR_MODEL=ilmu-asr-v4.2)
export function getVision(): AIProvider | null; // ILMU (ILMU_VISION_MODEL=ilmu-vision-v1.3) unless switched; null => photo import disabled, CSV still works
```
**ILMU API — verified facts (RESEARCH.md §1, checked 4 Dec 2026).** Replace any earlier assumption with these:
| Item | Value |
|---|---|
| Base URL | `https://api.ilmu.ai/v1` (OpenAI-compatible Chat Completions; env `ILMU_BASE_URL`) |
| Auth | `Authorization: Bearer sk-…` (env `ILMU_API_KEY`) |
| LLM (extract, change, question, reply, CSV-header fallback) | `ilmu-mini-v3.3` (env `ILMU_LLM_MODEL`) — 200K context, JSON mode, function calling, streaming |
| ASR | `POST /v1/audio/transcriptions`, multipart: `file`, `model=ilmu-asr-v4.2` (env `ILMU_ASR_MODEL`), optional `language` (`en`/`ms`/`zh` — **omit** for code-switched notes), `prompt` (spelling bias), `response_format=json` |
| ASR formats | flac, m4a, mp3, mp4, mpeg, mpga, **ogg, webm**, wav — Telegram OGG/Opus and browser webm go in **as-is, no ffmpeg** |
| ASR limits | 25 MB body, 70 min; responses can take up to 120 s → client timeout **180 s** |
| Vision (rate-card photos) | `ilmu-vision-v1.3` (env `ILMU_VISION_MODEL`) via chat completions with an `image_url` data-URL content part |
| Rate limit | **60 RPM per model**, shared by every key in the org. 429 carries `x-ilmu-error-code`: `rate_limit.exceeded` → retry after `Retry-After`; `billing.token_quota_exhausted` → **do not retry**. 402 `billing.no_allocation` → do not retry (PAYG credit is zero). Failed requests are not billed. |
| List models | `GET /v1/models` (used by `/api/health`) |

- `ilmu.ts`: uses the `openai` npm SDK with `baseURL = ILMU_BASE_URL`, `apiKey = ILMU_API_KEY` for **both** `chat.completions.create` and `audio.transcriptions.create`. `capabilities = { asr: true, vision: true, jsonMode: true, acceptsAudio: ['audio/ogg','audio/opus','audio/webm','audio/mp4','audio/m4a','audio/x-m4a','audio/mpeg','audio/wav','audio/flac'] }`. ASR call: filename forced to `voice.ogg` for `audio/ogg`/`audio/opus`/`.opus` documents (rename `.opus` → `.ogg`), `voice.webm` / `voice.m4a` otherwise; `prompt` = up to 40 workspace aliases and item names (e.g. "P4.8, moving head, lapel, MITEC, pax"). Chat calls: `temperature 0` (0.4 for reply), `reasoning_effort: 'low'` (reasoning is on by default and billed as output), `response_format` per §6.2. Unit-test the adapter with recorded HTTP fixtures (no live calls in CI).
- `openai-compat.ts`: same shapes, configured by `FALLBACK_BASE_URL`, `FALLBACK_API_KEY`, `FALLBACK_LLM_MODEL`, `FALLBACK_ASR_MODEL`, `FALLBACK_VISION_MODEL`. Used only if `AI_PROVIDER`/`ASR_PROVIDER` is switched (documented in README; disclosed in submission). Automatic switch-over for one request is allowed only when ILMU returns 5xx/timeout twice or a non-retryable billing error **and** `FALLBACK_API_KEY` is set; the run logs `provider` so FR-4 is auditable.
- `mock.ts`: looks up `fixtures/sandbox/*.json` and `fixtures/eval/*.json` by `sha256(normalised input)`; unknown input → deterministic minimal JSON. Used by CI, Playwright and **sandbox sample notes** (cached results).
- Audio formats: Telegram voice = `audio/ogg` (opus); forwarded WhatsApp notes arrive as `audio` or `document` with `.opus`/`audio/ogg`/`audio/opus`; browser = `audio/webm` (Chrome/Firefox) or `audio/mp4` (Safari), chosen with `MediaRecorder.isTypeSupported`. **No transcoding**: if `mime ∉ capabilities.acceptsAudio` → `415 ASR_UNSUPPORTED_AUDIO`. Limits: owner ≤ 20 MB (Telegram bot download cap) and ≤ 10 min; web upload ≤ 4 MB through the route (Vercel body limit 4.5 MB — larger files use a Supabase signed upload URL, then the server downloads from Storage); sandbox ≤ 60 s / 2 MB.
- Timeouts and retries: LLM `timeoutMs` default 60,000; ASR **180,000**; vision 90,000. Retry up to 2× (backoff 500 ms, 1,500 ms + jitter, or `Retry-After` if larger) on 5xx, timeout, and 429 with `x-ilmu-error-code = rate_limit.exceeded`. **Never retry** 429 `billing.token_quota_exhausted` or 402 `billing.no_allocation` → error `PROVIDER_QUOTA_EXHAUSTED`. A process-local token bucket keeps ILMU calls ≤ 50 RPM per model (headroom under the 60 RPM org limit). Log `{purpose, provider, model, ms, tokens, ok, ilmu_error_code?}`; never log prompt bodies in production (transcripts are user data).

### 6.2 JSON completion helper (`lib/ai/json.ts`)

```ts
export async function completeJSON<T>(schema: z.ZodType<T>, messages: ChatMessage[], opts: CompleteOpts):
  Promise<{ ok: true; data: T; attempts: number } | { ok: false; error: 'INVALID_JSON' | 'SCHEMA' | 'PROVIDER'; detail: string }>;
```
1. Call `complete` with `json: true`. The ILMU adapter sends `response_format: {type:'json_schema', json_schema:{name, schema: zodToJsonSchema(schema), strict: true}}`; if ILMU rejects it (400), it retries once with `{type:'json_object'}` and the schema pasted into the prompt. **JSON mode guarantees valid JSON, not your schema** — Zod is the gate. Every prompt itself says "Output JSON only" (required for json_object). Never use `json_object` for a call where `{}` is a valid answer. `temperature` 0 for extract/change/question/import, 0.4 for reply; `reasoning_effort: 'low'`.
2. Strip Markdown code fences (```` ```json … ``` ````, which some ILMU models emit); take the substring from the first `{` to the last `}`; `JSON.parse`.
3. `schema.safeParse`. On failure, **one repair attempt**: append assistant message (the bad output) + user message `"Your JSON failed validation: <zod issues, max 10, path: message>. Return the corrected JSON only."`
4. Still failing → `{ok:false}`. The caller's fallback is defined per prompt (6.4–6.7).
5. After schema validation, a **semantic validator** runs (e.g. every `item_ref` exists in catalogue, dates are real dates, option ids belong to the given set). Semantic failures are corrected in code (set `item_ref = null`, drop invalid option) — never by asking the LLM again.

### 6.3 Catalogue rendering and alias matching (`lib/ai/catalogue.ts`)

**Normaliser** `norm(s)`: lowercase → NFKD and strip diacritics → replace `[^a-z0-9.\s]` with space → map number words (BM + EN: `satu 1, dua 2, tiga 3, empat 4, lima 5, enam 6, tujuh 7, lapan 8, sembilan 9, sepuluh 10, sebelas 11, dua belas 12, dua puluh 20, ratus ×100, ribu ×1000, one..twenty, hundred, thousand, k → 000` e.g. `1.5k → 1500`) → collapse spaces → apply workspace synonym map from `config.extraction_hints` lines shaped `"a = b"` (e.g. `lampu = light`, `mik = mic`, `lori = lorry`, `skrin = screen`, `tetamu = pax`, `orang = pax`).

**Prematch** `prematch(transcript, catalogue) → Prematch[]` (type `Prematch` is exported from `lib/domain/jobspec.ts`, §4.1):
```ts
type Prematch = { phrase: string; code: string; alias: string; score: number; span: [number, number] };
```
- Slide windows of 1–5 tokens over `norm(transcript)`. For every item alias `a` (plus `name`): score = `1.0` if window === norm(a); else `max(tokenSetJaccard(window, a), trigramSimilarity(window, a))`.
- Keep the best (window, code) pairs with score ≥ `alias_prematch_min` (0.5), non-overlapping greedy by score, max 20.
- Packages get scale words for free: aliases like `"big concert sound"`, `"concert sound"`, `"sound besar"`, `"full pa"`; the **pax tier is chosen by the engine**, never by the LLM. So "big concert sound for 1500 pax" → prematch `SND-LA-PKG` (score 1.0 on "big concert sound") + pax 1500 → engine tier C.

**Catalogue block** injected into prompts (one line per active item, ≤ 120 items; if more, include only items with prematch score ≥ 0.3 plus all packages):
```
CODE | name | unit | aliases
SND-LA-PKG | Line array sound package (tiered by pax) | per_day package | big concert sound; concert sound; line array; PA system; sound besar; full PA; sistem bunyi
LED-P48 | LED wall P4.8 (per sqm) | per_day sqm, presets: Standard 6m x 3.5m; Widescreen 10m x 3.5m | LED screen; big LED; LED wall; skrin LED; LED backdrop; video wall
...
```

### 6.4 Prompt (a): extraction → `JobSpec` (`lib/ai/prompts/extract.ts`)

**System prompt (verbatim template; `{{…}}` filled by code):**
```
You are the extraction module of Setia, a backstage assistant for {{workspace_name}}, a {{vertical_label}} business in Malaysia.
You read the transcript of a CLIENT's voice note or message that the business OWNER forwarded to you.
Clients speak Bahasa Melayu, English, Manglish or a mix, with slang and fillers ("bro", "lah", "je", "macam", "around", "boleh tak").
Your ONLY job: convert the request into JSON that matches the schema. You never price anything, never invent items, never write to the client.

RULES
1. Items: map each product or service the client asks for to exactly ONE code from CATALOGUE, using names and aliases.
   If nothing fits, use "item_ref": null and keep the client's words. Never output a code that is not in CATALOGUE.
2. Put the client's own words for each line in "free_text" (max 80 characters).
3. Quantities: convert words to numbers ("dua" = 2, "a dozen" = 12, "sepasang" = 2; "a", "an", "one", "satu", "sebuah", "se-" = 1). If no number is said, use null. Never guess a number.
4. Sizes: "6 by 3.5", "6m x 3.5m", "enam kali tiga setengah meter" -> {"width_m": 6, "height_m": 3.5}.
   Vague sizes ("big", "besar", "gila besar", "full stage") -> size null, and add an ambiguity.
5. Dates: today is {{message_date}} ({{message_weekday}}), timezone Asia/Kuala_Lumpur. Resolve "14hb Dis", "14 Dec", "next Saturday", "Sabtu ni"
   to YYYY-MM-DD. If no year is said, use the next occurrence on or after today. Multi-day events list every show day.
   Rehearsal / setup days the client asks for go in "rehearsal_days" as a count, not in show_dates.
6. Pax / guests: "1.5k pax", "seribu lima ratus orang", "around 1500", "dalam 300 orang" -> integer. "around"/"lebih kurang" is fine: confidence 0.8.
7. Venue: short label only, e.g. "MITEC, KL" or "Dewan Seri Siantan, Shah Alam".
8. Privacy: NEVER output personal names, phone numbers, IC numbers, emails, addresses of homes, or bank details. Write "[name]" instead of any person's name.
9. Scale phrases ("big concert sound", "sound besar untuk 1500 orang", "full PA") map to the PACKAGE item whose aliases match. Do not choose a tier or size; the business's own code does that from pax.
10. Do NOT add things the client did not ask for. Crew, consoles, transport and accessories are added automatically by the business's rules.
11. Confidence (0 to 1) for each line and in field_confidence for show_dates, venue, pax:
    0.9+ stated explicitly; 0.6-0.89 clearly implied; below 0.6 a guess (prefer null instead of guessing).
12. "intent": "new_job" for a new enquiry; "change_request" if it modifies an existing booking (cancel, tambah, tukar, update, instead, jadi);
    "unclear" if you cannot tell.
13. List every unclear point in "ambiguities" with the field it affects. Do not ask questions yourself.
14. Output ONE JSON object only. No markdown, no comments.

DOMAIN HINTS
{{extraction_hints}}

CATALOGUE (code | name | unit | aliases)
{{catalogue_block}}

ALIAS PRE-MATCHES (found by simple text matching; they may be wrong)
{{prematches_block}}
```

**User template:**
```
CHANNEL: {{channel}}
TRANSCRIPT:
"""
{{transcript_redacted}}
"""

Return JSON exactly in this shape:
{
  "intent": "new_job" | "change_request" | "unclear",
  "title": string (max 60 chars, e.g. "MITEC dinner, 1,500 pax"),
  "event_type": string | null,
  "venue": {"label": string, "city": string | null} | null,
  "show_dates": ["YYYY-MM-DD", ...],
  "rehearsal_days": integer | null,
  "pax": integer | null,
  "hours_per_day": number | null,
  "flags": {"outstation": boolean},
  "lines": [{"free_text": string, "item_ref": string | null, "quantity": integer | null,
             "size": {"width_m": number, "height_m": number} | null, "days": integer | null,
             "hours": number | null, "confidence": number}],
  "field_confidence": {"show_dates": number, "venue": number, "pax": number},
  "ambiguities": [{"field": string, "reason": string}],
  "language": "ms" | "en" | "mixed"
}
```
Zod schema `ExtractionOutput` mirrors this. **Mapping to `JobSpec`** (code): assign `l1…ln`, `origin:'extracted'`, `next_line_seq = n+1`; `rehearsal_days` → `applyOps(set_rehearsal)`; `client_label` from `clients` table (`next_client_label`); `ambiguities[]` from the LLM are **advisory** — the binding list is recomputed by `findAmbiguities` (5.9) and LLM ones are merged only as `LOW_FIELD_CONFIDENCE` hints.

**Confidence handling**: line `confidence < min_line_confidence (0.6)` → `ITEM_AMBIGUOUS`; field confidence `< min_field_confidence (0.7)` on a required field → `LOW_FIELD_CONFIDENCE`; `item_ref` not in catalogue → set null → `UNKNOWN_ITEM`; prematch says code X with score 1.0 but LLM chose Y → keep LLM choice, lower confidence to 0.55 → asks.

**Fallback** if `completeJSON` fails twice: run state `failed` with `EXTRACTION_FAILED`; Telegram replies "Maaf, saya tak dapat faham nota ini. Boleh taip ringkas?" with the redacted transcript attached so the owner can correct it as text.

### 6.5 Prompt (b): change-request extraction → `ChangeOp[]` (`prompts/change.ts`)

**System:**
```
You are the change-request module of Setia for {{workspace_name}} ({{vertical_label}}, Malaysia).
The OWNER forwarded a CLIENT message that changes an EXISTING job. Convert it into a list of operations on the CURRENT JOB below.
You never price anything. You never invent items. Output JSON only.

OPERATIONS (use only these):
- {"op":"add_line","line":{"free_text","item_ref","quantity","size","days","hours","pax","notes","confidence","preset_id":null}}
- {"op":"remove_line","target":{"line_id"} or {"item_ref"}}
- {"op":"update_line","target":{...},"set":{"quantity"?,"size"?,"days"?,"hours"?,"pax"?,"item_ref"?}}
- {"op":"set_show_dates","dates":["YYYY-MM-DD",...]}
- {"op":"set_rehearsal","count":integer,"dates":["YYYY-MM-DD",...] or null}
- {"op":"set_pax","pax":integer}
- {"op":"set_venue","venue":{"label","city"}}
- {"op":"set_hours_per_day","hours":number}
- {"op":"set_flag","flag":"outstation","value":boolean}
- {"op":"note","text":string}
Every operation also has "evidence" (the client's exact words, max 120 chars) and "confidence" (0 to 1).

RULES
1. Refer to existing lines by their line_id from CURRENT JOB. Use item_ref only for new lines.
2. "cancel / buang / tak payah / remove" -> remove_line. "tambah lagi 2 / add 2 more" on an existing line -> update_line with the NEW TOTAL quantity
   (current quantity + added). "jadi 350 / naik jadi 350 orang" -> set_pax 350 (or update_line quantity for that line).
3. "add 2 rehearsal days / 2 hari rehearsal" -> set_rehearsal count 2 (add to existing rehearsal count if the client says "another"). dates null unless the client says them.
4. Date moves ("tukar ke Sabtu", "shift to the 19th") -> set_show_dates with all new show dates. Today is {{message_date}} ({{message_weekday}}).
5. Items not in CATALOGUE -> add_line with item_ref null.
6. If the client says "the rest stays the same / yang lain sama", output only the changes.
7. If part of the message is unclear, add it to "ambiguities"; do not guess.
8. Privacy: never output names, phone numbers, IC numbers or bank details.

CURRENT JOB (line_id | item_ref | item name | quantity | size | days)
{{current_job_block}}
Show dates: {{show_dates}}; rehearsal dates: {{rehearsal_dates}}; pax: {{pax}}; venue: {{venue}}

CATALOGUE (code | name | unit | aliases)
{{catalogue_block}}
```
**User:**
```
TRANSCRIPT:
"""
{{transcript_redacted}}
"""
Return JSON: {"ops":[...], "ambiguities":[{"field":string,"reason":string}],
              "summary_en": string (max 120 chars), "summary_ms": string (max 120 chars)}
```
Post-validation (code): unknown `line_id` → try matching by `item_ref` → else reject op (`UNKNOWN_TARGET`, becomes question `ITEM_AMBIGUOUS` with current lines as options); `add_line` with an `item_ref` already present → rewritten as `update_line` with `quantity = existing + new`; ops with `confidence < 0.6` are **held** and become a question ("Did the client mean … ?" Yes/No options carrying the op). Expected output for sample s4 (§10.3): `[remove_line{line_id:'l6'}, set_rehearsal{count:2,dates:null}, add_line{item_ref:'TRN-3T',quantity:1}]`.

**Routing new vs change** (`kind:'auto'`): Telegram reply-to a Setia job message → change for that job. Web "Add change" → change. Otherwise extraction (6.4) runs first; if `intent === 'change_request'` the pipeline asks `JOB_TARGET_UNCLEAR` (3 most recent open jobs + "New job") unless exactly one job was touched in the last 48 h, then re-runs as change.

### 6.6 Prompt (c): clarifying question (`prompts/question.ts`)

Code decides **what** to ask (5.9) and **which options** exist; the LLM only phrases it naturally in the owner's language. Input is the top `Ambiguity`.

**System:**
```
You write ONE short clarifying question for the OWNER of {{workspace_name}} (not for the client).
The owner reads it on a phone between jobs. Language: {{owner_language}} ("ms" = Bahasa Melayu, "en" = English, "mixed" = natural Malaysian rojak).
Rules: max 140 characters; one question only; refer to the client's own words in quotes when helpful; no greetings; no emojis.
You are given OPTIONS with ids. Write a short label (max 40 characters) for each option id you are given, in the same language.
You may NOT add, remove or reorder options. Output JSON only.
```
**User:**
```
CONTEXT: {{job_title}}, {{show_dates_human}}, {{pax_human}}
AMBIGUITY: {{code}} on {{field_path}}
CLIENT WORDS: "{{evidence}}"
OPTIONS:
{{#each options}}- id: {{id}} | meaning: {{meaning}}{{/each}}
Return: {"question": string, "options": [{"id": string, "label": string}]}
```
Validation: `options.map(o=>o.id)` must equal the given ids in order, 2–4; labels ≤ 40 chars; question ≤ 140 chars and ends with `?`. **Fallback templates** (no LLM) per code, e.g. `MISSING_SIZE`: EN `"Big LED screen — which size did they mean?"` / MS `"Skrin LED besar — saiz yang mana?"` with preset labels; `MISSING_PAX`: `"How many pax for {{title}}?"`. Example output for s1:
`{"question":"\"One big LED screen\" — our standard 6m × 3.5m P4.8 backdrop, or the widescreen?","options":[{"id":"o1","label":"Standard 6m × 3.5m P4.8"},{"id":"o2","label":"Widescreen 10m × 3.5m P4.8"}]}`. Free-text answers on web/Telegram are parsed by the change prompt (6.5) with the question as context.

### 6.7 Prompt (d): reply draft in owner's tone (`prompts/reply.ts`)

The reply is text the **owner** sends to the client as themselves. Numbers are never written by the LLM: it must use placeholders, which code replaces.

**System:**
```
You draft a WhatsApp-style reply that {{owner_role_label}} of {{workspace_name}} will send to their client. The owner will read and send it themselves.
Write like the owner: match the TONE SAMPLES (formality, slang, sign-off). Language: {{reply_language}} ("ms", "en" or "mixed" = natural Malaysian rojak).
Rules:
- Max 900 characters. Friendly, clear, no emojis unless the tone samples use them.
- Use these placeholders exactly, never write any amount, percentage or date yourself:
  {{TOTAL}} {{DEPOSIT}} {{BALANCE}} {{QUOTE_LINK}} {{VERSION}} {{EVENT_DATE}}
- Mention what is included in plain words using the ITEMS list (no prices).
- If ASSUMPTIONS exist, mention them briefly so the client can correct them.
- For a revised quote, say what changed using CHANGES.
- Payment: say "Payment details will be sent separately." Never write bank names, account numbers or phone numbers.
- Never mention Setia, AI, or that this was drafted automatically.
Output JSON only.
```
**User:**
```
KIND: {{new_quote | revised_quote}}
TONE SAMPLES:
{{tone_samples}}             # 2-3 past replies from workspaces.tone.sample_replies (owner-written, PII-free)
SIGN-OFF: {{sign_off}}
EVENT: {{job_title}}
ITEMS: {{items_plain}}       # e.g. "line array sound (for 1,500 pax), 6 wireless handheld + 2 lapel mics, 6m x 3.5m P4.8 LED backdrop, 12 moving heads, crew and transport"
ASSUMPTIONS: {{assumptions}}
CHANGES: {{diff_summary}}    # only for revised_quote
Return: {"reply": string, "language": "ms" | "en" | "mixed"}
```
`reply_language` = workspace default, overridden by the client transcript's language when `tone.mirror_client_language` is true. Validation: must contain `{{TOTAL}}` and `{{QUOTE_LINK}}`; rejected if regex finds `RM\s?\d`, `\d+(\.\d+)?\s?%`, `\b01\d[- ]?\d{7,8}\b`, `\b\d{6}-\d{2}-\d{4}\b`, `\b\d{10,16}\b`, or the word "Setia" (unless it appears inside the venue label). Fallback: a fixed bilingual template. Placeholders are filled with `formatRM`, version `v2`, date `14 Dec 2026 (Mon)`, link `{NEXT_PUBLIC_APP_URL}/q/{token}`.

### 6.8 Rate card import prompt (`prompts/ratecard-import.ts`, SHOULD)

- CSV: parsed deterministically (`papaparse`) with header aliases (`code|kod`, `name|item|nama`, `rate|price|harga`, `unit|unit_type`, `cost|kos`, `category|kategori`, `aliases`, `tier_*`); RM strings → sen via `parseRM("RM1,234.50") === 123450`. No LLM unless headers are unrecognised.
- Photo (`ilmu-vision-v1.3`, image sent as a base64 data URL in an `image_url` content part) or pasted text (`ilmu-mini-v3.3`) with system prompt: *"Extract a price list into JSON items. Do not invent prices. Copy numbers exactly as written. unit_type must be one of per_day, per_unit, per_pax, flat, per_hour; if unsure use per_unit and set needs_review true. Prices in RM as strings exactly as printed."* Output `{items:[{name, category_guess, unit_type, unit_label, price_rm, tiers:[{label,min,max,price_rm}], aliases_guess:[], needs_review, source_text}], inventory:[{name, quantity}], rules_guess:[{kind, text}]}`.
- Code assigns codes (`slugify(name).toUpperCase().slice(0,20)` unique), converts RM → sen, marks every item `needs_review`. **Nothing is written to `rate_items` until the owner confirms** in the review screen; confirm creates a new `rate_cards` version (copy-on-write) and activates it. Old quote versions keep their snapshot.

### 6.9 ASR post-processing & language spans
After `transcribe`, `redact()` (§11.2) runs, then `languageSpans(text)` tags tokens as `ms` / `en` using a bundled wordlist (`lib/ai/lang-words.ts`: ~2,000 common BM words + BM affix rules `ber-, me-, di-, -kan, -nya, -lah`), merges runs, returns char-offset spans for the brain view highlight. `language` = `mixed` if each language covers ≥ 15% of tokens.

### 6.10 Evaluation (`scripts/eval-extraction.ts`)
`fixtures/eval/*.json` = `{transcript, message_date, workspace, expected: Partial<JobSpec>}` (TSL's forwarded enquiries, PII-redacted, owner-verified). Script prints per-field accuracy (`show_dates`, `venue`, `pax`, each line's `item_ref`, `quantity`, `size`) and a Markdown table pasted into the README. Owner feedback in the console (`/api/jobs/:id/feedback`) logs `extraction.field_marked` events used by `/bukti`.

---

## 7. API routes (Next.js route handlers)

Common rules: JSON bodies validated with Zod (400 `{error:{code:'BAD_REQUEST', issues}}`); auth via Supabase session cookie (`requireUser()`); membership via `assertMember(workspace_id, roles)` (403 `FORBIDDEN`); all responses `Cache-Control: no-store` except `/bukti`. Error envelope everywhere: `{ error: { code: string, message: string, message_ms?: string, retry_after_s?: number } }`. Money fields always `_sen` integers.

### 7.1 `POST /api/telegram/webhook`
`export const maxDuration = 300`. Request flow, in this order, all before the response is returned (target < 1 s):
1. Compare header `X-Telegram-Bot-Api-Secret-Token` to `TELEGRAM_WEBHOOK_SECRET` with a constant-time compare (else **401**, no body). The secret is set with `setWebhook({ secret_token })` by `scripts/set-telegram-webhook.ts` (1–256 chars of `A-Za-z0-9_-`).
2. Parse the update JSON; `insert into telegram_updates(update_id) on conflict do nothing returning update_id`. No row returned → it is a Telegram resend: return **200** immediately and do nothing.
3. `await bot.handleUpdate(update)` (grammY `Bot` created once per cold start with `botInfo` from env to skip `getMe`; we do not use `webhookCallback`, so there is no 10 s grammY timeout to hit). Handlers only do fast work (DB lookups, `getFile`, `sendMessage` ack, inserting `inbound_messages` + `pipeline_runs`) and register heavy work with **`after(() => runPipeline(runId, telegramEmitter))`** — ASR (up to ~120 s), LLM and PDF never run before the response.
4. Return `200`. Any handler error is logged and still returns 200 (otherwise Telegram retries the same update forever).
- Unknown Telegram user (no `telegram_links` row) → reply with link instructions; process nothing.
- Handlers:
  - `/start <6-digit code>` → validate `telegram_link_codes` (unused, not expired) → insert `telegram_links` → "Linked to {workspace}."
  - Audio intake — accept **all three** shapes, because a WhatsApp voice note shared into Telegram usually arrives as `message.audio` or `message.document` (an `.opus` file), not `message.voice`:
    - `message.voice` (`audio/ogg`),
    - `message.audio` (any `audio/*`, incl. `.opus`/`.m4a`/`.mp3`),
    - `message.document` where `mime_type` starts with `audio/` **or** `file_name` ends in `.opus|.ogg|.oga|.m4a|.mp3|.wav|.webm` (also `video_note` → treat as `audio/mp4`).
    Pick `file_id`, `file_size`, `mime_type`, `file_name`; if `file_size > 20 MB` → reply "Fail terlalu besar (had 20 MB). Boleh hantar yang lebih pendek? / File too large (20 MB limit)." and stop. Otherwise create `inbound_messages` (`kind 'voice'`, `audio_mime` normalised: `.opus` → `audio/ogg`) + `pipeline_runs` (`kind` = `change` if `(chat.id, reply_to_message.message_id)` is in `telegram_outbound`, which maps every bot message about a job to that job; else `auto`), reply **"Diterima — sedang proses… / Received, processing…"** within 3 s, then `after()` → `runPipeline`, whose ingest stage downloads via `getFile` → `https://api.telegram.org/file/bot<token>/<file_path>` (link valid ≥ 1 h) into `audio-temp/` and continues. A day-1 manual test (task B34 in BUILD_PLAN) forwards a real WhatsApp voice note to confirm which shape arrives.
  - `text` (not a command) → same as voice with text input.
  - `/baru` → next voice note forced `new_job`. `/kerja` → list 5 open jobs with status and inline buttons. `/bantuan` → help. `/ulang` → marks the next forwarded note as re-voiced (`source real_revoiced`).
  - Callback data (≤ 64 bytes): `ap:{quoteVersionId}` approve; `qa:{questionId}:{optionId}` answer; `sr:{jobId}` draft sub-rental; `jt:{questionId}:{optionIdx}` choose job target (option list stored on the question; a `{runId}:{jobId}` pair would be 76 bytes and exceed the 64-byte limit); `pdf:{quoteVersionId}` resend PDF.
- Every bot message about a job (draft, question, approval outputs) is recorded in `telegram_outbound(chat_id, message_id, workspace_id, job_id)` so a reply to it routes to that job.
- Draft message format (plain text, `parse_mode: HTML`):
```
Draft v1 · MITEC dinner, 1,500 pax
14 Dec 2026 (Mon) · MITEC, KL · Client A
Equipment RM35,000.00 · Crew RM8,000.00 · Transport RM2,000.00
Subtotal RM45,000.00 · SST RM2,900.00 (6% equipment, 8% crew & transport)
Total RM47,900.00 · Deposit 50% RM22,500.00
0 clashes · margin 71.9%
[Approve v1] [Open in console]
```
- After approval: message 1 = reply draft (plain text, ready to forward/copy); message 2 = PDF document `Quote-{slug}-v1.pdf`; message 3 = public link.
- Every callback handler calls `answerCallbackQuery` first (otherwise the client shows a spinner), then does its work; approval (PDF render) runs in `after()` and sends the three messages when done. PDFs are sent as a grammY `InputFile` buffer (send-by-URL only works for .pdf/.zip and needs a public URL).
- Response: always `200` quickly (Telegram retries otherwise).

### 7.2 `POST /api/ingest` (owner, web)
`multipart/form-data`: `workspace_id` (uuid), `mode` (`new` | `change` | `auto`), `job_id?` (required if `change`), and either `audio` (File) or `text` (string ≤ 4,000).
→ `202 { run_id, inbound_message_id, stream_url: "/api/runs/{run_id}/stream" }`
Errors: `413 AUDIO_TOO_LARGE` (> 4 MB through this route — Vercel's 4.5 MB body limit; the recorder caps at 5 min webm/Opus ≈ 1–2 MB), `415 ASR_UNSUPPORTED_AUDIO`, `409 OPEN_QUESTION` (answer it first), `429 RATE_LIMITED` (60 runs/hour/workspace).

### 7.3 `GET /api/runs/:runId/stream` (owner)
`text/event-stream`. Each SSE message: `id: {seq}\nevent: {type}\ndata: {json}\n\n`. Supports `Last-Event-ID` resume. Heartbeat comment every 15 s. Event types in §9.2. Executes the run if `queued` (atomic `update pipeline_runs set status='running' where id=$1 and status='queued' returning *`), else tails.

### 7.4 `POST /api/jobs/:id/answer`
Body `{ question_id: uuid, option_id?: string, free_text?: string }` (exactly one).
Flow: load open question → ops = option's ops, or parse `free_text` via change prompt → `applyOps` → `priceQuote` + `checkCapacity` → next ambiguity? new question : `create_quote_version`.
→ `200 { status: 'question', question: QuestionDTO } | { status: 'draft_ready', quote_version: QuoteVersionDTO, diff: QuoteDiff | null }`.
`QuestionDTO = { id, prompt, options:[{id,label}], allow_free_text }`. `QuoteVersionDTO = { id, version, parent_version_id, snapshot: QuoteResult, created_at }`.

### 7.5 `POST /api/jobs/:id/change`
Body JSON `{ text: string }` or multipart `audio` → same as `/api/ingest` with `mode:'change'`, returns `202 { run_id, stream_url }`. Pipeline: change prompt → ops → (question?) → new version with `parent_version_id = current_version_id`, `change_requests` row → final SSE event `diff` with `diffQuotes(lastApproved ?? parent, new)`.
`POST /api/jobs/:id/ops` (console manual edit): body `{ ops: ChangeOp[], base_version_id }` → `409 STALE_VERSION` if base ≠ current → `200 { quote_version, diff }`.

### 7.6 `POST /api/jobs/:id/approve`
Body `{ quote_version_id: uuid, override_warnings?: string[] }`.
Checks: version belongs to job and equals `current_version_id` (`409 STALE_VERSION`); no open question (`409 OPEN_QUESTION`); `snapshot.can_approve` (`422 NOT_APPROVABLE` with `unpriced[]`); `warn` warnings need not be overridden but are recorded.
Effects (in order; `approvals` is immutable so everything it stores is computed first):
1. Reply draft (6.7; fallback template on failure).
2. Render PDF from the snapshot and upload to `quotes/{ws}/{job}/v{n}.pdf` (on failure: `pdf_path = null`, event `pdf.failed`; `GET /api/quotes/:id/pdf` renders on demand).
3. Insert `approvals` (unique per version → a double tap returns the existing approval, 200).
4. Update job: `approved_version_id`, `status='approved'`, create `public_token` if null.
5. Upsert booking + allocations (5.5).
6. Events `approval.granted`, `reply.drafted`, `pdf.generated`.
→ `200 { approval_id, approved_at, reply_draft, pdf_url (signed, 10 min), public_url }`.

### 7.7 `GET /api/quotes/:id/pdf`
Auth: workspace member **or** `?token={public_token}` matching the job. Streams `application/pdf` (`Content-Disposition: inline; filename="Quote-{workspace-slug}-v{n}.pdf"`). Renders on the fly from the immutable snapshot if not stored. 404 for anything else (no existence leaks).

### 7.8 `POST /api/jobs/:id/payments`
Body `{ amount_sen: int>0, kind: 'deposit'|'balance'|'other', received_on: 'YYYY-MM-DD', note?: string ≤140 }` (no bank details; note rejected if it contains ≥ 8 consecutive digits). → `201 { payment, amount_paid_sen, balance_due_sen (vs current version), booking_status }`. Event `payment.recorded`. Promotes booking to `confirmed` when paid ≥ deposit required.

Also: `POST /api/jobs/:id/feedback` `{ quote_version_id, marks: [{field_path, correct: boolean, corrected_value?: unknown}] }` → 204. `POST /api/jobs/:id/subrental` `{ inventory_code }` → `{ text }` (templated, no AI, no supplier contact data): *"Hi, need to sub-rent 8 × moving head (beam/spot) for 19 Dec 2026, load-in morning, return 20 Dec. Please confirm availability and rate. — {workspace}"*.
`POST /api/q/:token/accept` (public) `{ version: int }` → records `quote_acceptances` + event `quote.accepted` (actor `client`) → 200; 409 if version is not the latest approved.

### 7.9 Sandbox `/api/sandbox/*` (public, no login, stateless)
Rate limit keys: `sbx:ip:{sha256(ip+salt)}` **5 live runs/hour** (PRD NFR-12) and 20/day; `sbx:global` `SANDBOX_GLOBAL_DAILY_CAP` (500) live runs/day **and** `sbx:global:min` 15 live runs/minute (each live run makes 2–4 ILMU calls; ILMU allows 60 RPM per model across the whole org, and TSL's real usage must never be starved); cached samples are unlimited but limited to 60 req/min/IP. On limit: `429 { error: { code:'RATE_LIMITED', message:'Demo limit reached — try a sample note', retry_after_s } }`.
- `POST /api/sandbox/session` → `{ session_token, companies: [{slug:'demo-av', name:'Demo AV Co'}, {slug:'demo-dapur', name:'Demo Dapur'}], samples: [{id, company, title, language, audio_url, transcript_preview, needs_state?: 'mitec_v1' | 'kenduri_v1'}] }`. `session_token` = HMAC-signed `{sid, iat}` (`SANDBOX_SECRET`), 24 h.
- `POST /api/sandbox/run` (`multipart` or JSON) `{ session_token, company, sample_id? | text? | audio?, state? }` → **SSE response body** (same events as §9.2). `state` = previous sandbox state token (for change samples); for samples with `needs_state`, server builds the fixture state itself (MITEC v1 approved + RM22,500 paid; Kenduri v1 + RM2,350.02 paid). Samples: transcript + extraction from fixtures (mock provider) but **engine runs live** on the demo workspace data. Custom audio/text: live ILMU calls; audio kept in memory only, never written to Storage. Final event `state` = `{ state_token }` where `state_token` = HMAC-signed, gzip+base64 JSON `{company, spec, versions:[{version, snapshot}], open_question, payments_sen}` (≤ 32 KB; older versions truncated to last 3).
- `POST /api/sandbox/answer` `{ session_token, state_token, question_id, option_id | free_text }` → `{ state_token, result: QuoteResult, question?: QuestionDTO, diff?: QuoteDiff }`.
- `POST /api/sandbox/approve` `{ session_token, state_token }` → `{ reply_draft, pdf_base64, quote_page_preview_url: "/q/demo-preview?s={state_token}" }` (preview renders from state, `noindex`).
- Every sandbox action logs one `events` row with `source='judge_sandbox'`, `workspace_id` = the demo workspace, payload `{sid_hash, action, sample_id, ms}` — no transcript of custom audio stored.

### 7.10 `GET /api/bukti/stats` (public)
Reads only `events.source in ('real_user','real_revoiced')` for `BUKTI_WORKSPACE_ID`; headline numbers are `real_user`, and `real_revoiced` counts are returned separately (`revoiced: {quotes, changes}`) and shown with a disclosure label (PRD §8 step 7). `team_test`, `judge_sandbox` and `seed` are never counted. `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`.
```ts
type BuktiStats = {
  workspace_label: 'Team Sound & Light'; since: string; updated_at: string;
  quotes_generated: number;           // count quote.version_created (version = 1)
  quotes_approved: number;            // count approval.granted
  change_orders: number;              // count change.applied
  questions_asked: number;            // count question.asked
  clashes_raised: number;             // count capacity.clash_detected
  subrental_alerts: number;           // count subrental.drafted
  total_rm_quoted_sen: number;        // Σ total_sen of the latest approved version per job
  median_minutes_to_approval: number | null; // inbound_messages.received_at -> approvals.approved_at for v1
  baseline_median_minutes: number | null;    // workspace.config.baseline
  extraction_accuracy: { fields_marked: number; correct: number; pct_bps: number } | null;
  daily: { date: string; quotes: number; changes: number }[]; // last 14 days
  sandbox_runs_excluded: number;      // shown as "judge sandbox runs (not counted): N"
};
```

### 7.11 Rate card import
- `POST /api/workspaces/:id/ratecard/import` (owner/manager) multipart `file` (jpg/png/webp ≤ 4 MB — the browser downsizes photos to ≤ 2,000 px / ≤ 2 MB before upload because Vercel caps bodies at 4.5 MB; csv ≤ 1 MB) or `text`. PDFs are not accepted (matches `ratecard_imports.file_kind`); owners photograph or screenshot the page instead. → `202 { import_id }`, then `GET .../import/:importId` → `{ status, proposed: ImportProposal }`. (May run synchronously and return `200 { import_id, proposed }` if < 50 s.)
- `ImportProposal = { items: [{temp_id, code, name, category, unit_type, unit_label, rate_sen, cost_sen: null, tiers: [{label,min,max,rate_sen}], aliases: string[], needs_review: boolean, source_text}], inventory: [{temp_id, code, name, quantity_owned}], rules_guess: [{kind, text}], warnings: string[] }`.
- `POST .../import/:importId/confirm` body `{ items: EditedItem[], inventory: EditedInventory[], activate: boolean }` → creates new `rate_cards` (version + 1), copies current rules, inserts items/tiers/inventory, activates if requested → `200 { rate_card_id, version, item_count }`. Event `ratecard.imported`.

### 7.12 Misc
- **Data deletion (FR-35, P0):** `DELETE /api/jobs/:id` (owner) → removes Storage objects under `quotes/{ws}/{job}/` and any `audio-temp` object of its inbound messages, then `rpc('delete_job')` (§3.3) → `204`; event `job.deleted` (payload `{job_short_id}` only, `job_id` null). `DELETE /api/workspaces/:id` (owner; body `{confirm_slug}` must equal the slug) → removes every Storage object under `{ws}/` in all buckets, then `rpc('delete_workspace')` → `204`. Both are synchronous, so deletion completes immediately (well inside FR-35's 24 h). Demo workspaces (`is_demo`) and `BUKTI_WORKSPACE_ID` reject workspace deletion unless `?force=1` from a team member. UI: job header menu "Delete job" and Settings "Danger zone", both with typed confirmation.
- `POST /api/workspaces/:id/telegram-code` (owner) → `{ code: '493027', deep_link: 'https://t.me/{bot}?start=493027', expires_at }` (15 min).
- `GET /api/cron/daily` (Vercel Cron **once a day** — Hobby plans only allow daily crons; `Authorization: Bearer {CRON_SECRET}`) → deletes `audio-temp` objects older than 60 min and nulls `audio_path`; deletes `imports` older than 24 h; deletes `rate_limits` rows older than 2 days, `telegram_updates` older than 7 days, `pipeline_run_events` older than 30 days; runs `select 1` against Postgres (keep-warm). → `{ deleted_audio, deleted_imports }`. The same purge function also runs opportunistically in `after()` at the end of every pipeline run, so stray audio never waits a day.
- **Keep-warm** (Supabase free projects pause after 7 idle days; judging runs through 14 Dec and possibly Finals): (1) `.github/workflows/keep-warm.yml` on `schedule: '0 */6 * * *'` curls `${{ vars.APP_URL }}/api/health?deep=1` (GitHub Actions repository variable, not a secret), which does a real DB read; (2) the external uptime monitor (NFR-8, every 5 min) hits `/api/health` (ILMU/Telegram checks cached; DB read only with `deep=1`, so point the monitor at `?deep=1` hourly or at the shallow URL every 5 min); (3) the daily cron above. Any one of the three is enough; all three are cheap.


---

## 8. Pages and screens

Design language: shadcn/ui, Tailwind, mobile-first (owners live on phones), BM/EN toggle stored in a cookie (`lang=ms|en`); all UI strings in `lib/i18n/{en,ms}.ts`. Money always right-aligned, tabular numerals. Brand colours on `/q` come from `workspaces.brand`; Setia's own brand appears only on `/`, `/cuba`, `/bukti`, `/console`.

### 8.1 Landing `/`
Components: `Hero` (tagline *Anda urus show, Setia urus kertas.* / *You run the show. Setia runs the paperwork.*, CTAs **Cuba Setia** → `/cuba`, **Lihat bukti** → `/bukti`), `PainStrip` (4 cards: Manglish → spec, clash → sub-rental, change → diff, chats → audit), `HowItWorks` (5 steps with the brain view looped as a muted autoplay recording), `AIvsCode` ("ILMU understands · code calculates" two-column), `OneEngine` (AV ↔ caterer toggle showing the same receipt component with each demo company's lines), `Privacy` (no client messaging, audio deleted, no IC/phone/bank), `Footer` (GitHub, video, "Built with ILMU"). Static; no data fetching.

### 8.2 Sandbox `/cuba` (public)
Layout (desktop: 3 columns; mobile: stacked):
- `DemoBanner`: "Demo data — prices are illustrative. Nothing you record is stored."
- `CompanySwitcher`: segmented control **Demo AV Co | Demo Dapur**; switching resets state and swaps samples.
- `SampleCards`: per company (§10.3). Each card: title, language tag (Manglish / BM / EN), ▶ play (audio from `/public/samples`), "Send to Setia". Change samples show "starts from: MITEC v1, deposit RM22,500 paid".
- `Recorder`: hold-to-record or tap start/stop, 60 s max, live level meter; plus "Type instead" textarea (≤ 1,000 chars).
- `BrainView` (§9) in the centre.
- Right rail: `QuestionCard` (when asked), `ApprovePanel` (Approve → shows reply draft with Copy button, Download PDF, "Open client page" preview), `DiffView` (for changes), `CapacityBadges`, `VersionTimeline` (v1 → v2 → v3 within the session).
- States: `idle`, `uploading`, `running` (brain view), `question`, `draft_ready`, `approved`, `rate_limited` (friendly card + "samples still work"), `error` (retry + "try a sample"), `mic_denied` (fallback to text).
- Reset button clears the state token.

### 8.3 Owner console `/console` (auth: Supabase magic link)
`console/layout.tsx`: left nav (Inbox, Audit, Rate card, Inventory, Settings), workspace switcher (user's memberships), "New note" floating button (record / upload / paste text → `POST /api/ingest`, then navigates to the job or shows the brain view in a sheet).

**Inbox** (`/console`): `InboxList` rows — title, client label, show date, status chip (`Needs answer` amber, `Draft ready` blue, `Approved` green, `Change pending` purple, `Clash` red badge overlay), total, balance due, updated "3 min ago". Tabs: All / Needs me / Upcoming / Done. Realtime: Supabase Realtime on `jobs` for the workspace. Empty state: "Forward a client's voice note to @{bot} or press New note" + Telegram link card.

**Job detail** (`/console/jobs/[id]`):
- `JobHeader`: title (editable), dates (show + rehearsal chips), venue, pax, client label, status, `VersionPicker` (v1, v2, v3 with approved tick).
- Tabs: **Quote** (default) | **Brain** | **Diff** | **Audit** | **Gear & crew**.
  - Quote tab: `QuoteTable` grouped by category; each line has a `WhyPopover` (explanation, tier table, origin "added with Follow-spot"); unpriced lines shown in red with "Fix" (opens question or item picker → `ops`); inline qty edit → `POST /ops` (creates a new version). `TotalsBlock`: subtotal, discounts, SST (one row per `tax_lines` entry; hidden when not registered), total, deposit required, paid, **Balance due before load-out**.
  - Brain tab: replay of the run that produced the selected version (from `pipeline_run_events`), with transcript (redacted) and language highlights; feedback toggles on each chip (✓ / ✗ → `/feedback`).
  - Diff tab: `DiffView` (§8.4).
  - Audit tab: `AuditTimeline` for the job: input received (channel, duration) → transcript → version created → question asked/answered → approval (who, when, channel) → PDF → client viewed / accepted → payments. Each node links to its version.
  - Gear & crew tab: gear list and crew call from the selected version, per date; capacity rows with status colours; "Draft sub-rental request" per clashing item.
- `ActionRail` (right / bottom sheet on mobile): open `QuestionCard`; **Approve vN** (disabled with reason if `can_approve=false`, warnings listed with "approve anyway" checkbox for `warn` items); after approval: Copy reply, Download PDF, Copy client link, Send via Telegram to me; **Add change** (record / text); `PaymentsCard` (record deposit / balance; shows outstanding); `MarginCard` (margin %, floor, OT warning); `CapacityCard`.
- States: loading skeleton; `running` (live brain view in a sheet); `needs_answer`; `draft_ready`; `approved`; `stale` (newer version exists banner); `error` (run failed → retry, or "type it instead").

### 8.4 Diff view (`components/diff/DiffView.tsx`, page `/console/jobs/[id]/diff`)
Split before/after on desktop, stacked on mobile. Header: "v1 (approved 4 Dec 14:02) → v2 (draft)". Sections: **Lines** (removed: red background, strike-through; added: green; changed: amber with old → new values per changed field), **Totals** (`TotalsDelta` table: subtotal, SST, total, deposit required, paid, balance due — delta coloured, arrows), **Dates**, **Gear** (`−4 Follow-spot`, `+1 3-ton lorry`), **Crew** (person-days), **Capacity** (new clashes). Animation: lines slide in 60 ms staggered; totals count from before to after over 600 ms. Footer: **Approve v2** button.

### 8.5 Audit `/console/audit`
Virtualised table of `events` for the workspace: time (MYT), type, job, version, actor (owner email masked `a***@…`), channel, source badge (`real` = real_user / `re-voiced` = real_revoiced / `team test` = team_test / `sandbox` = judge_sandbox / `seed`). Filters: job, type, date range, source. Export CSV (server-generated, no transcript bodies). Clicking a row opens a drawer with the payload (redacted).

### 8.6 Rate card `/console/ratecard`
- `ItemsTable`: columns code, name, category, unit, rate (RM input → sen), cost, tiers (chip "3 tiers"), aliases (chips, add/remove), companions, rehearsal ✓, active toggle. Inline edits write directly via Supabase (RLS: owner/manager) to the **draft** rate card; "Publish rate card vN+1" activates it (only draft cards are edited; active card is read-only; "Edit" clones active → draft).
- `TierDrawer`: rows label/min/max/rate/cost with validation (contiguous, non-overlapping, ascending).
- `CompanionDrawer`: parent → companion code, mode, qty/ratio.
- `RulesForm`: one card per rule kind with typed fields (SST: "SST-registered" toggle + rate per category in % with a persistent amber "Confirm with your accountant" note; deposit % + basis `subtotal` (pre-SST) | `total`, multi-day tiers, rehearsal % per category, minimum RM, surcharges list with condition builder, margin floor, overtime hours/cost/item).
- **Test panel**: paste a sentence → runs extraction + engine against the draft card (does not save) to preview a quote.
- Import button → upload → `/console/ratecard/import/[importId]` (`ImportReview`: proposed items with `needs_review` highlighted, source text snippet beside each, edit then Confirm).

### 8.7 Inventory & bookings `/console/inventory`
- `InventoryTable`: code, name, owned, unit, sub-rent cost, supplier label, tight threshold.
- `BookingsCalendar`: month view; rows = inventory items, columns = days; cell = `used/owned` with heat colour (green < 70%, amber ≥ 70%, red > 100%); click cell → bookings using it that day. Toggle "show tentative".
- `BookingDialog`: add an external booking (label, dates, status, allocations).
- Job bookings link back to the job.

### 8.8 Settings `/console/settings`
Workspace name, brand (logo upload to `brand/`, primary colour, address line, footer note, quote terms), tone (default language, sign-off, 2–3 sample replies), vertical config (labels, required fields, thresholds; advanced JSON editor validated by Zod), Telegram link (generate code / QR), members (invite by email, role), baseline minutes for `/bukti`.

### 8.9 Public quote page `/q/[token]`
Server component; looks up job by token with the secret-key server client; shows the **latest approved** version. Branded header (logo, business name, colour). Sections: event summary (title, dates, venue, pax), line items grouped (name, qty × days, amount; explanations collapsed under "How this is priced"), totals (subtotal, SST, total, deposit required, paid, balance due), assumptions, terms, "Payment details will be sent separately.", version label "Quotation v2 · 4 Dec 2026", **Accept quotation v2** button (→ `/api/q/:token/accept`, then "Accepted on …" state), Download PDF. States: `active`, `accepted`, `superseded` (banner "A newer quotation was issued" when viewing `?v=1`), `not_found` (generic 404). `robots: noindex`. Logs `quote.viewed` (once per IP-hash per day). No Setia branding unless `brand.show_powered_by` is true.

### 8.10 `/bukti`
Header "Real usage by Team Sound & Light (with consent)". Stat tiles: quotes generated, approved, change orders, clarifying questions, clashes & sub-rental alerts, total RM quoted, median time voice note → approved quote vs baseline (bar). Extraction accuracy (%, fields marked). 14-day activity chart. Footnotes: "Real TSL usage only. Judge sandbox runs ({n}) are excluded. Client names and numbers are anonymised. Last updated {time}." No raw transcripts. ISR `revalidate = 60`. Empty state before data: "Live from 5 Dec 2026".

### 8.11 PDF (`lib/pdf/QuoteDocument.tsx`)
A4 portrait. Header: logo, business name, address line, "QUOTATION", number `{SLUG}-{job short id}-v{n}`, date, client label, event summary. Table grouped by category: description, qty, days, rate, amount; explanation lines in 8 pt grey if `pdf.show_explanations`. Totals block (subtotal, discounts, one row per SST rate group e.g. "SST 6% (Equipment)" / "SST 8% (Crew & Transport)" — no SST rows if `sst_registered=false`, total, deposit required, amount paid, **Balance due before load-out**). Assumptions, terms, "Payment details will be sent separately." Footer: version, page x/y, "Prices valid 14 days" (from terms). Fonts: Inter (embedded). BM labels if `pdf.language` = `ms`.

---

## 9. Brain view (animation spec)

### 9.1 Stages
| # | Stage | Visual | Min display | Triggered by |
|---|---|---|---|---|
| 1 | Listen | Waveform bars (64 peaks) draw left→right; duration label | 600 ms | `audio.received` |
| 2 | Transcribe | Transcript types in (typewriter, 15 ms/char, max 1,500 ms total; then snaps); BM spans teal underline, EN spans amber underline, numbers bold | 800 ms | `asr.done` |
| 3 | Understand | Spec chips pop in (scale 0.8→1, spring, 120 ms stagger): date (`CalendarDays` icon), venue (`MapPin`), pax (`Users`), then one chip per line ("6 × wireless handheld"). Chips with confidence < threshold get a dashed border and "?" | 120 ms × chips | `extract.chip` (×n) |
| 4 | Match | From each line chip an arrow/connector animates to a catalogue pill ("big concert sound → Line array package · tier C (1,500 pax)") | 150 ms each | `resolve.line` (×n) |
| 5 | Price | Receipt panel "prints" downward: each line slides from top with a paper-feed motion, amount counts up 250 ms; subtotal/SST/total/deposit count up 500 ms at the end; companion lines show a small "auto" tag | 180 ms/line | `price.line` (×n), `price.totals` |
| 6 | Check | Capacity badges flip in per inventory item (ok green / tight grey / clash red pulse); clash card slides in with the shortfall sentence | 300 ms | `capacity.result` |
| 7a | Ask | Question card rises from bottom with options as large buttons; receipt dims and the ambiguous line shows "?" | — | `question` |
| 7b | Diff (changes) | Receipt splits into before/after columns; removed lines turn red and collapse, added slide in green; totals delta | 900 ms | `diff` |
| 8 | Ready | Approve button glows once; stopwatch shows elapsed since `run.started` | — | `draft.ready` |

Icons come from `lucide-react`; no emoji characters in the UI.

Pacing is client-side: events go into a queue; each is rendered no earlier than the previous stage's min display time, so fast servers still look deliberate and cached sample runs replay identically. Total animation budget for s1 ≈ 9–12 s. `prefers-reduced-motion`: no motion, stages appear instantly with fades ≤ 150 ms. Elapsed timer (top-right) uses server timestamps (`at`).

### 9.2 SSE event contract (`lib/pipeline/emitter.ts`)
```ts
type PipelineEvent =
  | { type: 'run.started'; at: string; run_id: string; kind: 'new_job' | 'change' | 'auto'; company?: string }
  | { type: 'audio.received'; at: string; duration_s: number; peaks: number[] /* 64 values 0..1 */ }
  | { type: 'asr.done'; at: string; text: string; language: 'ms'|'en'|'mixed'; spans: { start: number; end: number; lang: 'ms'|'en' }[]; ms: number }
  | { type: 'extract.chip'; at: string; field: 'show_dates'|'venue'|'pax'|'line'|'rehearsal'|'hours'; label: string; line_id?: string; confidence: number; low: boolean }
  | { type: 'resolve.line'; at: string; line_id: string; free_text: string; item_code: string | null; item_name: string | null; tier_label: string | null; confidence: number }
  | { type: 'ops'; at: string; ops: ChangeOp[]; rejected: { op: ChangeOp; reason: string }[]; summary: string }  // change runs
  | { type: 'price.line'; at: string; line: QuoteLine }
  | { type: 'price.unpriced'; at: string; line: UnpricedLine }
  | { type: 'price.totals'; at: string; totals: QuoteTotals; margin: MarginReport | null }
  | { type: 'capacity.result'; at: string; report: CapacityReport }
  | { type: 'question'; at: string; question: QuestionDTO }
  | { type: 'diff'; at: string; diff: QuoteDiff; from_version: number; to_version: number }
  | { type: 'draft.ready'; at: string; quote_version_id?: string; version: number; can_approve: boolean }
  | { type: 'state'; at: string; state_token: string }        // sandbox only
  | { type: 'run.error'; at: string; code: string; message: string; message_ms: string; retryable: boolean }
  | { type: 'run.done'; at: string; timings_ms: Record<string, number> };
```
Order for a new job: `run.started → audio.received? → asr.done? → extract.chip* → resolve.line* → price.line* → price.unpriced* → price.totals → capacity.result → (question | draft.ready) → run.done`. For text input, `audio.received`/`asr.done` are replaced by an `asr.done` with `ms: 0` so the transcript stage still animates. Every event is also persisted (`pipeline_run_events`) for owner runs (not sandbox).

### 9.3 Pipeline (`lib/pipeline/run.ts`) pseudo-code
```ts
export async function runPipeline(runId: string, emit: Emit): Promise<void> {
  const run = await claimRun(runId);                    // queued -> running, else return
  const ctx = await loadWorkspace(run.workspace_id);    // catalogue, rules, inventory, config, tone
  emit({ type: 'run.started', ... });
  const input = await loadInbound(run.inbound_message_id);
  let transcript = input.text;
  if (input.kind === 'voice') {
    const audio = await downloadTemp(input.audio_path);
    emit({ type: 'audio.received', duration_s, peaks: computePeaks(audio) });
    const asr = await withStage('asr', () => getASR().transcribe(audio, input.audio_mime));
    await deleteTemp(input.audio_path);                 // ALWAYS, also in finally{}
    transcript = redact(asr.text);
    await saveTranscript(input.id, transcript, languageSpans(transcript));
    emit({ type: 'asr.done', ... });
  }
  const kind = await decideKind(run, transcript, ctx);  // 6.5 routing
  const { spec, baseVersion } = kind === 'change'
    ? await changeFlow(run, transcript, ctx, emit)      // prompt (b) + applyOps
    : await newJobFlow(run, transcript, ctx, emit);     // prompt (a) + JobSpec mapping
  const result = priceQuote({ spec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen: await paymentsFor(run.job_id) });
  result.capacity = checkCapacity({ result, ...ctx.inventoryFor(spec, run.job_id) });
  streamReceipt(result, emit);
  const amb = findAmbiguities(spec, ctx.catalogue, ctx.config, prematches);
  if (amb.some(a => a.blocking) || result.unpriced.length) {
    const q = await askQuestion(amb[0], ctx, spec);     // prompt (c) or fallback
    await saveQuestion(q, run); emit({ type: 'question', question: q });
    await setRun(runId, { status: 'done', result: { spec, provisional: result } });
  } else {
    const v = await createQuoteVersion(run, spec, result, baseVersion);
    if (baseVersion) emit({ type: 'diff', diff: diffQuotes(lastApproved ?? baseVersion.snapshot, result), ... });
    emit({ type: 'draft.ready', quote_version_id: v.id, version: v.version, can_approve: result.can_approve });
  }
  emit({ type: 'run.done', timings_ms });
}
```
Every stage logs an `events` row (§11.6). Errors in any stage → `run.error` + `pipeline_runs.status='failed'`; audio deletion runs in `finally`.

---

## 10. Seed data (ALL PRICES ARE DEMO VALUES)

`scripts/seed.ts` is the source of truth; it inserts both demo workspaces with `is_demo = true`, `data_source = 'seed'`, all `events.source = 'seed'`, and writes the same data to `lib/engine/__tests__/fixtures/*.ts` via `pnpm seed:fixtures` (so tests and DB never drift). Re-running the seed deletes demo workspace data only (`where workspace_id in (demo ids)`, inside a transaction with `set local setia.allow_purge = 'on'` so append-only triggers allow the reset; never used for real workspaces). The TSL workspace is created empty (slug `team-sound-light`, `vertical 'av'`, AV config template, **`data_source = 'real_user'` set explicitly**; the column default is the safe `team_test`) and filled from TSL's real rate card on Day 1.

### 10.1 Demo AV Co (`slug: demo-av`)

`config` (abridged):
```json
{
  "vertical_label": "live event AV production (sound, lighting, LED)",
  "labels": {"job":"Show","job_ms":"Show","show_day":"Show day","show_day_ms":"Hari show","pax":"pax","pax_ms":"pax"},
  "categories": [
    {"key":"equipment","label":"Equipment","label_ms":"Peralatan","order":1,"gear_list":true},
    {"key":"crew","label":"Crew","label_ms":"Kru","order":2,"crew_list":true},
    {"key":"transport","label":"Transport","label_ms":"Pengangkutan","order":3,"gear_list":true}
  ],
  "required_fields": ["show_dates"],
  "extraction_hints": [
    "PA = sound system", "FOH = front-of-house mixing console", "lapel = clip-on mic = mic kolar",
    "moving light = moving head = sharpy", "follow spot = spot light ikut orang", "LED backdrop = LED wall behind stage",
    "lampu = light", "mik = mic", "lori = lorry", "skrin = screen", "orang = pax", "tetamu = pax",
    "walk-in = VIP entrance moment", "rehearsal = raptai"
  ],
  "thresholds": {"min_line_confidence":0.6,"min_field_confidence":0.7,"alias_prematch_min":0.5,"max_questions_per_run":3},
  "rehearsal_placement": "before_show",
  "pdf": {"show_explanations": true, "language": "en", "terms": ["Prices valid 14 days.", "Load-in times to be confirmed 3 days before the show.", "Payment details will be sent separately."]},
  "baseline": null
}
```
`brand`: `{ "primary_hex": "#0F172A", "accent_hex": "#F59E0B", "address_line": "Shah Alam, Selangor (demo)", "footer_note": "Demo company — illustrative prices" }`. `tone`: `{ "default_language": "mixed", "sign_off": "Thanks bro — Demo AV Co", "mirror_client_language": true, "sample_replies": ["Hi bro, quote attached for the MITEC dinner. Total includes SST. 50% deposit to lock the date. Anything to change just let me know.", "Salam, sebut harga dah siap. Deposit 50% untuk sahkan tarikh. Apa-apa perubahan bagitahu je."] }`.

**Rate items** (rate card "Demo AV Co 2026", v1, active). Rates in RM (seed converts to sen). `R` = rehearsal_applicable.

| Code | Name | Cat | Unit type / label | Rate (RM) | Cost (RM) | Tiers | Aliases | Companions | R |
|---|---|---|---|---|---|---|---|---|---|
| SND-LA-PKG | Line array sound package | equipment | per_day / package (is_package) | — | tiered | basis pax: A 1–300 **3,500** (cost 600) · B 301–800 **6,500** (1,000) · C 801–2,000 **12,000** (1,800) · D 2,001–5,000 **18,000** (2,800) | big concert sound; concert sound; line array; PA system; full PA; sound besar; sistem bunyi; sound system | CON-AUD per_job 1; CRW-AUDIO per_job 2; CRW-CHIEF per_job 1; CRW-HAND per_job 8; PWR-GEN per_job 1; TRN-5T per_job 1 | ✓ |
| SND-SPK-PKG | Conference speaker package (2 tops, small mixer, 1 tech-ready) | equipment | per_day / package (is_package) | 1,200 | 150 | — | simple sound; sound simple; speaker kecil; small PA; sound for talk; PA kecil | CRW-AUDIO per_job 1 | ✓ |
| MIC-WL-HH | Wireless handheld mic | equipment | per_day / pcs | 150 | 10 | — | wireless mic; handheld; wireless handheld; cordless mic; mic tangan; mic wireless | RF-COORD per_job 1 | ✓ |
| MIC-WL-LAP | Wireless lapel mic | equipment | per_day / pcs | 150 | 10 | — | lapel; clip-on mic; collar mic; mic kolar; lavalier | RF-COORD per_job 1 | ✓ |
| MIC-HEADSET | Wireless headset mic | equipment | per_day / pcs | 180 | 12 | — | headset mic; headmic; mic kepala | RF-COORD per_job 1 | ✓ |
| RF-COORD | Wireless frequency coordination | equipment | flat / job | 500 | 0 | — | frequency coordination; RF plan | — | ✓ |
| CON-AUD | Digital audio console (FOH) | equipment | per_day / pcs | 1,800 | 150 | — | mixer; console; mixing desk; FOH desk; audio console | — | ✓ |
| SND-MON | Stage monitor wedge | equipment | per_day / pcs | 120 | 8 | — | monitor; wedge; foldback; monitor speaker | — | ✓ |
| LX-MH | Moving head (beam/spot) | equipment | per_day / pcs | 350 | 40 | — | moving light; moving head; beam light; sharpy; lampu bergerak; moving lights | CON-LX per_job 1; CRW-LX per_job 2; RIG-TRUSS per_job 1 | ✓ |
| LX-WASH | LED wash / par light | equipment | per_day / pcs; presets: `p12` 12 — small ballroom, `p24` 24 — full ballroom | 60 | 5 | — | wash light; par light; uplight; par can; lampu warna | — | ✓ |
| LX-FS | Follow-spot | equipment | per_day / pcs | 600 | 50 | — | follow spot; followspot; spotlight ikut; spot light ikut orang | CRW-FS per_unit 1 | ✓ |
| CON-LX | Lighting console | equipment | per_day / pcs | 1,500 | 120 | — | lighting desk; lighting console; grandMA | — | ✓ |
| LX-HAZE | Hazer | equipment | per_day / pcs | 250 | 20 | — | smoke machine; hazer; haze; asap | — | ✓ |
| LED-P39 | LED wall P3.9 indoor (fine pitch) | equipment | per_day / sqm | tiered | — | basis quantity: A 1–20 **250** (cost 25) · B 21–50 **220** (25) | P3.9; fine LED; LED halus; fine pitch LED | VID-PROC per_job 1; CRW-LED per_job 2 | ✓ |
| LED-P48 | LED wall P4.8 | equipment | per_day / sqm; presets: `std` Standard 6m × 3.5m backdrop, `wide` Widescreen 10m × 3.5m | tiered | — | basis quantity: A 1–20 **180** (cost 20) · B 21–50 **150** (20) · C 51+ **130** (20) | LED screen; LED wall; big LED; LED besar; skrin LED; LED backdrop; video wall | VID-PROC per_job 1; CRW-LED per_job 2 | ✓ |
| VID-PROC | LED processor & video switcher | equipment | per_day / set | 1,350 | 100 | — | video switcher; processor; switcher | — | ✓ |
| VID-PROJ | Projector 6K lumens + 120" screen | equipment | per_day / set (is_package) | 900 | 80 | — | projector; projektor; projector dengan skrin; screen projector | — | ✓ |
| RIG-TRUSS | Truss & rigging package (up to 12 m span) | equipment | flat / job | 3,800 | 900 | — | truss; rigging; goal post truss | — | ✓ |
| PWR-GEN | 100 kVA silent generator (incl. 10 h diesel) | equipment | per_day / unit | 3,100 | 1,900 | — | genset; generator; power backup | — | ✓ |
| CRW-AUDIO | Sound engineer | crew | per_day / person | 800 | 550 | — | sound engineer; audio engineer; soundman | — | ✓ (ot) |
| CRW-LX | Lighting operator | crew | per_day / person | 700 | 480 | — | lighting operator; LD; lighting guy | — | ✓ (ot) |
| CRW-LED | LED / video technician | crew | per_day / person | 600 | 400 | — | LED tech; video tech | — | ✓ (ot) |
| CRW-FS | Follow-spot operator | crew | per_day / person | 300 | 200 | — | spot operator | — | ✓ (ot) |
| CRW-HAND | Stagehand / rigger | crew | per_day / person | 250 | 150 | — | stagehand; rigger; helper; budak setup | — | ✗ (ot) |
| CRW-CHIEF | Crew chief / project manager | crew | per_day / person | 600 | 420 | — | PM; crew chief; project manager | — | ✓ (ot) |
| CRW-OT | Crew overtime | crew | per_hour / crew-hour | 60 | 45 | — | overtime; OT; lebih masa | — | ✗ |
| TRN-5T | 5-ton truck delivery & collection (Klang Valley) | transport | flat / job | 2,000 | 1,200 | — | truck; delivery; lori 5 tan | — | ✗ |
| TRN-3T | 3-ton lorry on standby | transport | per_day / vehicle | 800 | 500 | — | lorry; lori; 3 ton; standby lorry; lori standby | — | ✗ |
| TRN-KM | Outstation mileage | transport | per_unit / km | 4 | 2.5 | — | mileage; outstation travel | — | ✗ |

Sort order = table order. `ot_eligible = true` for crew rows marked (ot).

**Rules** (params JSON):
```json
[
  {"kind":"tax","name":"SST (per category)","params":{"sst_registered":true,"label":"SST","rate_bps_by_category":{"equipment":600,"crew":800,"transport":800},"default_rate_bps":800,"confirm_note":"Demo rates. Rental of equipment 6% (from 1 Jan 2026), services 8%. Confirm with TSL / accountant."}},
  {"kind":"deposit","name":"50% deposit (pre-SST subtotal)","params":{"rate_bps":5000,"basis":"subtotal","round_to_sen":1}},
  {"kind":"multi_day_discount","name":"Multi-day equipment discount","params":{"categories":["equipment"],"tiers":[{"min_days":2,"bps":1000},{"min_days":3,"bps":1500}]}},
  {"kind":"rehearsal_day","name":"Rehearsal: 50% equipment, full crew","params":{"by_category":{"equipment":5000,"crew":10000},"placement":"before_show"}},
  {"kind":"minimum_charge","name":"Minimum job","params":{"subtotal_sen":150000,"label":"Minimum charge","category":"equipment"}},
  {"kind":"surcharge","name":"Outstation","params":{"id":"outstation","label":"Outstation (outside Klang Valley)","categories":["equipment","crew"],"bps":1000,"when":{"type":"flag","flag":"outstation"}}},
  {"kind":"margin_guardrail","name":"Margin floor","params":{"floor_bps":2500}},
  {"kind":"overtime","name":"Crew overtime","params":{"crew_day_hours":10,"ot_item_code":"CRW-OT","ot_cost_per_hour_sen":4500}}
]
```
(SST registration, per-category rates and deposit basis are demo values. Per RESEARCH §6: rental of tangible assets is 6% from 1 Jan 2026, most other taxable services 8%, F&B 6%, thresholds RM1m–1.5m are reported differently and many SMEs are not registered at all. Ask TSL on Day 1 whether they are registered and what their accountant charges per category; set `sst_registered=false` if not.)

**Inventory** (`subrent` = cost per unit per day, supplier label "Partner rental (KL)" unless noted):

| Code | Name | Unit | Owned | Sub-rent (RM) | Linked rate items (basis, qty_per) |
|---|---|---|---|---|---|
| LA-SYS | Line array system | set | 2 | 1,500 | SND-LA-PKG (fixed, 1) |
| SPK-SYS | Conference speaker set | set | 3 | 200 | SND-SPK-PKG (fixed, 1) |
| MIC-HH | Wireless handheld mic | pcs | 16 | 30 | MIC-WL-HH (quantity, 1) |
| MIC-LAP | Wireless lapel mic | pcs | 8 | 30 | MIC-WL-LAP (quantity, 1) |
| MIC-HS | Wireless headset mic | pcs | 4 | 35 | MIC-HEADSET (quantity, 1) |
| CON-AUD | Digital audio console | pcs | 2 | 600 | CON-AUD (quantity, 1) |
| SND-MON | Monitor wedge | pcs | 12 | 25 | SND-MON (quantity, 1) |
| LX-MH | Moving head | pcs | 16 | 180 | LX-MH (quantity, 1) |
| LX-WASH | LED wash / par | pcs | 48 | 15 | LX-WASH (quantity, 1) |
| LX-FS | Follow-spot | pcs | 4 | 250 | LX-FS (quantity, 1) |
| CON-LX | Lighting console | pcs | 2 | 500 | CON-LX (quantity, 1) |
| LX-HAZE | Hazer | pcs | 4 | 60 | LX-HAZE (quantity, 1) |
| LED-P39 | LED P3.9 panels | sqm | 24 | 80 | LED-P39 (quantity, 1) |
| LED-P48 | LED P4.8 panels | sqm | 48 | 60 | LED-P48 (quantity, 1) |
| VID-PROC | LED processor / switcher | set | 2 | 400 | VID-PROC (quantity, 1) |
| VID-PROJ | Projector + screen | set | 3 | 300 | VID-PROJ (quantity, 1) |
| TRUSS-SET | Truss & rigging set | set | 2 | null | RIG-TRUSS (fixed, 1) |
| TRUCK-5T | 5-ton truck | vehicle | 1 | 900 ("Lorry hire partner") | TRN-5T (fixed, 1) |
| LORRY-3T | 3-ton lorry | vehicle | 1 | 450 ("Lorry hire partner") | TRN-3T (quantity, 1) |

(PWR-GEN is always hired from a partner; it has no inventory link.)

**Existing bookings** (status `confirmed`, `job_id null`, source `seed`):
1. **"KLCC corporate gala (Client K)"**, 2026-12-19 → 2026-12-19: LX-MH 12, CON-LX 1, MIC-HH 8, LA-SYS 1, LED-P48 21.
2. **"Shah Alam wedding (Client W)"**, 2026-12-12 → 2026-12-13: LX-MH 4, CON-AUD 1, LED-P39 24, SPK-SYS 1, MIC-HH 4.

### 10.2 Demo Dapur (`slug: demo-dapur`)

`config` (abridged): `vertical_label "catering (kenduri, corporate buffet)"`, labels `{job:"Event", job_ms:"Majlis", show_day:"Event day", show_day_ms:"Hari majlis", pax:"pax", pax_ms:"tetamu"}`, categories `food` (label "Food" / "Makanan", order 1, gear_list false), `service` ("Service" / "Servis", 2, crew_list true), `rental` ("Rental" / "Sewaan", 3, gear_list true), `delivery` ("Delivery" / "Penghantaran", 4, gear_list true); `required_fields ["show_dates","pax"]`; `rehearsal_placement "none"`; hints `["kenduri = feast/wedding reception", "khemah = canopy tent", "tetamu = orang = pax", "air = drinks", "kawah = large wok", "lauk = dish", "pinggan kaca = glass crockery"]`; `pdf.language "ms"`. `tone.sign_off "Terima kasih — Demo Dapur"`, `default_language "ms"`.

**Rate items:**
| Code | Name | Cat | Unit | Rate (RM) | Cost (RM) | Tiers (basis pax) | Aliases | Companions |
|---|---|---|---|---|---|---|---|---|
| DP-NM-A | Nasi Minyak Set A (nasi minyak, ayam masak merah, dalca sayur, acar buah, papadom) | food | per_pax | tiered | 9.50 | A 50–299 **18.00** · B 300–599 **16.50** · C 600+ **15.00** | nasi minyak; set kenduri; nasi minyak ayam merah; ayam masak merah | DP-SERVER per_pax ratio 50; DP-DELIVERY per_job 1 |
| DP-NM-B | Nasi Minyak Set B (Set A + daging masak hitam) | food | per_pax | tiered | 12.00 | A **21.00** · B **19.50** · C **18.00** | nasi minyak daging; set B; daging masak hitam | DP-SERVER per_pax 50; DP-DELIVERY per_job 1 |
| DP-NB-A | Nasi Briyani Ayam | food | per_pax | tiered | 10.00 | A **19.00** · B **17.50** · C **16.00** | briyani; nasi beriani; biryani ayam; briyani ayam | DP-SERVER per_pax 50; DP-DELIVERY per_job 1 |
| DP-NB-K | Nasi Briyani Kambing | food | per_pax | tiered | 15.00 | A **26.00** · B **24.00** · C **22.00** | briyani kambing; mutton biryani; beriani kambing | DP-SERVER per_pax 50; DP-DELIVERY per_job 1 |
| DP-AIR | Air sirap bandung / teh o ais | food | per_pax | 1.50 | 0.40 | — | air sirap; sirap bandung; air; drinks; teh o ais | — |
| DP-DESSERT | Pencuci mulut (puding roti / buah potong) | food | per_pax | 2.00 | 0.80 | — | dessert; pencuci mulut; puding; buah | — |
| DP-KUIH | Kuih-muih (3 jenis) | food | per_pax | 2.50 | 1.00 | — | kuih; kuih muih; kuih-muih | — |
| DP-SERVER | Pelayan / server (5 jam) | service | per_unit / person | 120 | 80 | — | server; pelayan; waiter; waitress | — |
| DP-BUFFET | Set buffet line (chafing dish, meja, skirting) | rental | flat / set | 350 | 120 | — | buffet line; chafing dish; meja buffet | — |
| DP-KHEMAH | Khemah 20'×20' + 10 meja + 80 kerusi | rental | flat / set | 850 | 500 | — | khemah; canopy; tent; kanopi | — |
| DP-PINGGAN | Pinggan kaca & cutlery | rental | per_pax | 1.20 | 0.30 | — | pinggan kaca; crockery; pinggan mangkuk | — |
| DP-DELIVERY | Penghantaran (dalam 30 km dari Shah Alam) | delivery | flat / job | 150 | 90 | — | delivery; hantar; penghantaran; transport | — |

Tier ranges: A `50–299`, B `300–599`, C `600+` (max null).

**Rules:** tax `{"sst_registered":true,"label":"SST","rate_bps_by_category":{"food":600,"service":600,"rental":600,"delivery":600},"default_rate_bps":600,"confirm_note":"Demo: F&B 6% applied to the whole catering bill. Whether off-premise catering is F&B is unverified; confirm with an accountant."}`; deposit `{"rate_bps":3000,"basis":"total","round_to_sen":1}`; surcharge `{"id":"weekend","label":"Weekend surcharge","categories":["food"],"bps":500,"when":{"type":"weekday","days":[0,6]}}`; minimum `{"subtotal_sen":100000,"label":"Minimum order","category":"food"}`; margin `{"floor_bps":3000}`. No multi-day, rehearsal or overtime rules.

**Inventory:** `DP-KITCHEN` "Kitchen capacity" unit `pax/day` owned **600**, sub-rent null, linked from DP-NM-A, DP-NM-B, DP-NB-A, DP-NB-K (basis pax, 1); `KAWAH` "Kawah besar" owned 2 (not linked; informational); `VAN` "Van penghantaran" owned 2, linked from DP-DELIVERY (fixed 1); `KHEMAH-SET` owned 3, linked from DP-KHEMAH (quantity 1).

**Existing booking:** "Majlis perkahwinan (Client P)", 2026-12-26, confirmed: DP-KITCHEN 200, VAN 1.

### 10.3 Sandbox samples (`fixtures/sandbox/*.json`)
Each fixture: `{ id, company, title, language, message_date, audio_url, transcript, needs_state?, extraction | change_output, question_output?, reply_output }`. `message_date` for fixtures is fixed at **2026-12-04** so results are reproducible (s3 uses relative "next Saturday" → 2026-12-12).

**s1 — Manglish promoter (Demo AV Co)** — "Promoter, MITEC dinner"
> "Eh bro, for the dinner at MITEC on 14th Dec, around 1,500 pax, client wants that big concert sound, maybe 6 wireless handhelds, 2 lapel, and one big LED screen behind the stage for the gimmick. Lighting also need la, moving heads around 12, and 4 follow spot for the walk-in. Can quote me by tonight ah?"

Expected: `show_dates ["2026-12-14"]`, venue "MITEC, KL", pax 1500 (conf 0.8), lines SND-LA-PKG, MIC-WL-HH 6, MIC-WL-LAP 2, LED-P48 size null, LX-MH 12 (conf 0.8), LX-FS 4. Question `MISSING_SIZE` → options Standard 6m × 3.5m / Widescreen 10m × 3.5m. Answer Standard → v1 = **T1** (RM45,000.00 subtotal, SST RM2,900.00, RM47,900.00 total, deposit RM22,500.00).

**s2 — BM agency (Demo AV Co)** — "Agensi, makan malam korporat"
> "Salam bos, saya dari agensi. Kami ada majlis makan malam korporat di Hotel Majestic KL, 9 Januari, lebih kurang 400 orang. Perlukan sistem bunyi, empat mic wireless, dua mic kolar, projektor dengan skrin, dan lampu wash warna biru korporat. Boleh bagi sebut harga?"

Expected: `show_dates ["2027-01-09"]`, pax 400, lines SND-LA-PKG (→ tier B), MIC-WL-HH 4, MIC-WL-LAP 2, VID-PROJ (package → qty 1), LX-WASH qty null. Question `MISSING_QUANTITY` for wash lights → options from `LX-WASH.presets` (`12 — small ballroom`, `24 — full ballroom`). Answer 24 → priced draft.

**s3 — Vague big LED (Demo AV Co)** — "Launch, 'LED besar'"
> "Bro, nak LED besar for product launch at Sunway Pyramid Convention Centre next Saturday. Big big one ah, client nak wow. Sound simple je, MC with two mic."

Expected: `show_dates ["2026-12-12"]` (field confidence 0.75), lines LED-P48 size null, SND-SPK-PKG, MIC-WL-HH 2. Question `MISSING_SIZE` (Standard / Widescreen). Note: 12 Dec overlaps the "Shah Alam wedding" booking (SPK-SYS 1 of 3, MIC-HH 4 of 16 already out) but stock suffices → no clash.

**s4 — Change order (Demo AV Co, `needs_state: mitec_v1`, payment RM22,500 recorded)** — "Change: rehearsal + lorry"
> "Bro, update for MITEC ya. Cancel the 4 follow spots, client nak tambah 2 hari rehearsal before show, and we need one 3-ton lorry on standby."

Expected ops: `remove_line{line_id:'l6'}`, `set_rehearsal{count:2,dates:null}`, `add_line{item_ref:'TRN-3T',quantity:1}` → v2 = **T5**; diff = **T6**; balance due RM25,400.00 → RM62,790.00 (+RM37,390.00).

**s5 — Kenduri enquiry (Demo Dapur)** — "Kenduri kahwin, 300 tetamu"
> "Assalamualaikum kak, saya nak tempah katering untuk kenduri kahwin anak saya di Shah Alam, 26 Disember hari Sabtu. Dalam 300 orang. Nak nasi minyak ayam masak merah, air sirap, dengan khemah sekali. Berapa ya kak?"

Expected: `show_dates ["2026-12-26"]`, pax 300, lines DP-NM-A, DP-AIR, DP-KHEMAH → v1 = **T12** (total RM7,833.40, deposit 30% RM2,350.02). Personal relation ("anak saya") is fine; no names.

**s6 — Caterer change (Demo Dapur, `needs_state: kenduri_v1`, payment RM2,350.02)** — "Tetamu naik 350"
> "Kak, update sikit ya. Tetamu dah naik jadi 350 orang. Yang lain sama je."

Expected ops: `set_pax 350` → v2 = **T13** (total RM8,962.30, balance RM6,612.28), capacity `tight` (kitchen 550 of 600).

**s7 (bonus, for the video clash beat) — Date move (Demo AV Co, `needs_state: mitec_v1`)** — "Tukar ke Sabtu"
> "Bro, client tukar tarikh. Dinner MITEC jadi Sabtu 19 Dec, yang lain sama."

Expected ops: `set_show_dates ["2026-12-19"]` → clash = **T10** ("12 of 16 are booked … only 4 are free. Sub-rent 8?").

---

## 11. Security, privacy, reliability

### 11.1 Auth and tenancy
- Owners sign in with Supabase magic link; `/console/**` guarded in `middleware.ts` (redirect to `/login`).
- Every table has `workspace_id`; RLS (§3.2) enforces member-only reads; config writes need `owner|manager`. Secret-key client (`lib/db/admin.ts`, `SUPABASE_SECRET_KEY` = `sb_secret_…`, bypasses RLS like the legacy service_role key) is imported **only** in route handlers / pipeline and always after `assertMember()` or a verified token (Telegram link, public token, sandbox session). ESLint rule forbids importing `lib/db/admin` from `components/**` or any `'use client'` file.
- Public quote tokens: 22-char base62 from `crypto.getRandomValues` (≈131 bits); owner can rotate (new token invalidates old link).
- Telegram: webhook secret header; only linked Telegram user IDs are processed; link codes 6 digits, 15 min, single use, 5 attempts/hour per Telegram user.
- Sandbox: HMAC-SHA256 signed session and state tokens (`SANDBOX_SECRET`); state token contents are re-validated with Zod and re-priced server-side (client-supplied totals are never trusted).
- Headers (`next.config.ts`): CSP `default-src 'self'; img-src 'self' data: blob: {SUPABASE_URL}; media-src 'self' blob:; connect-src 'self' {SUPABASE_URL} wss://{SUPABASE_HOST}; frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: microphone=(self)`.
- Uploads: verify magic bytes (OGG `OggS`, WebM `1A45DFA3`, MP4 `ftyp`, WAV `RIFF`, MP3 `ID3`/`FFFB`, PNG, JPEG, PDF `%PDF`), size caps per §6.1/§7.11.
- Prompt injection: transcripts are wrapped in triple quotes and labelled as data; model output can only produce JSON validated against schemas and catalogue codes; LLMs never call tools, never see other workspaces' data, never see secrets.

### 11.2 PII redaction (`lib/privacy/redact.ts`)
Applied to every transcript **before** it is stored, logged, or sent to the extraction prompt; also applied to free text answers and payment notes.

| Pattern | Regex (JS, `gi`) | Replacement |
|---|---|---|
| MY IC number | `\b\d{6}[- ]?\d{2}[- ]?\d{4}\b` | `[IC]` |
| MY phone | `(?:\+?6?0)1[0-9][- ]?\d{3,4}[- ]?\d{4}\b` and landline `\b0[3-9][- ]?\d{3,4}[- ]?\d{4}\b` | `[PHONE]` |
| Email | `[\w.+-]+@[\w-]+\.[\w.-]+` | `[EMAIL]` |
| Bank account-like | `\b\d{10,16}\b` (after IC/phone) | `[ACCOUNT]` |
| Spoken digits run | 8+ consecutive number words (BM/EN) | `[NUMBER]` |
| Honorific + name | `\b(encik|en\.|puan|pn\.|cik|tuan|dato'?|datin|mr\.?|mrs\.?|ms\.?)\s+[A-Z][a-z]+(\s[A-Z][a-z]+)?` | `$1 [name]` |

The extraction prompt additionally forbids names (rule 8), and `client_label` is always generated (`Client A`). Unit tests: `redact.test.ts` with ≥ 15 cases (BM and EN, false-positive checks: "1,500 pax", "6m x 3.5m", "14 Dec", "RM45,000" must survive).

### 11.3 Audio lifecycle
- Owner audio: uploaded to `audio-temp/` (private) → transcribed → deleted immediately in `finally` (success or failure) → `audio_path = null`, `audio_deleted_at = now()`, event `audio.deleted`.
- Safety net: the purge runs after every pipeline run (`after()`) and in the daily cron `/api/cron/daily`; both delete anything older than 60 min.
- Sandbox audio: never written to Storage or DB; held in memory for the request only. Custom sandbox transcripts are not persisted (only counters).
- Real client audio is never committed to Git; `.gitignore` includes `*.ogg *.oga *.opus *.m4a *.mp3 *.wav *.webm` outside `public/samples/` (team-voiced, consented samples only).

### 11.4 Rate limiting (`lib/ratelimit.ts` → `rl_hit`)
| Key | Window | Limit |
|---|---|---|
| `sbx:ip:{hash}` live runs | 1 h / 24 h | 5 / 20 |
| `sbx:global:min` live runs | 60 s | 15 |
| `ilmu:{model}` (process-local token bucket) | 60 s | 50 |
| `sbx:ip:{hash}` any sandbox request | 60 s | 60 |
| `sbx:global` live runs | 24 h | `SANDBOX_GLOBAL_DAILY_CAP` (500) |
| `ws:{id}` ingest | 1 h | 60 |
| `tg:{telegram_user_id}` messages | 60 s | 20 |
| `q:{token}` accept | 1 h | 10 |
| `import:{ws}` | 1 h | 10 |
IP = first `x-forwarded-for` value; stored only as `sha256(ip + IP_HASH_SALT)`.

### 11.5 Error handling
| Code | Where | User-facing (EN / BM) | Retry |
|---|---|---|---|
| `ASR_FAILED` | ASR | "Couldn't hear that clearly — try again or type it." / "Tak dapat dengar dengan jelas — cuba lagi atau taip." | yes |
| `ASR_UNSUPPORTED_AUDIO` | ingest | "Audio format not supported." | no |
| `EXTRACTION_FAILED` | LLM | "Couldn't understand this note — type a short summary?" | yes |
| `PROVIDER_TIMEOUT` / `PROVIDER_RATE_LIMITED` | AI (429 `rate_limit.exceeded`, 5xx, timeout) | "Setia is busy — retrying…" (auto-retry 2×, honours `Retry-After`) | yes |
| `PROVIDER_QUOTA_EXHAUSTED` | AI (429 `billing.token_quota_exhausted`, 402 `billing.no_allocation`) | "AI quota reached — samples still work; type the note instead." Alert the team (log level `error`); switch to fallback only if configured | no |
| `NOT_APPROVABLE` | approve | lists unpriced lines | — |
| `STALE_VERSION` | approve/ops | "A newer draft exists — review v{n}." | — |
| `OPEN_QUESTION` | ingest/approve | "Answer the open question first." | — |
| `RATE_LIMITED` | sandbox/api | "Demo limit reached — try a sample note." | after `retry_after_s` |
| `PDF_FAILED` | approve | PDF regenerates on download | auto |
| `TELEGRAM_SEND_FAILED` | outputs | logged; console shows "Not delivered to Telegram" | yes |
Principles: the engine never throws for data problems (returns warnings/unpriced); route handlers catch everything, map to the envelope, log with `run_id`; partial results (e.g. transcript done, extraction failed) are kept so the owner can continue by typing; no stack traces to clients.

### 11.6 Event catalogue (`events.type`)
`input.received`, `asr.completed`, `audio.deleted`, `extraction.completed`, `extraction.failed`, `question.asked`, `question.answered`, `quote.version_created`, `change.requested`, `change.applied`, `capacity.clash_detected`, `subrental.drafted`, `approval.granted`, `reply.drafted`, `pdf.generated`, `pdf.failed`, `quote.viewed`, `quote.accepted`, `payment.recorded`, `booking.updated`, `ratecard.imported`, `ratecard.published`, `job.deleted`, `ratecard.item_updated`, `telegram.linked`, `telegram.update`, `extraction.field_marked`, `sandbox.run`, `sandbox.answer`, `sandbox.approve`. Payloads never contain transcripts of sandbox custom input, names, phones or bank data; owner events may contain the redacted transcript id (not text). `source` is set by server code, never from request input: `seed` for demo workspaces touched by seed scripts; `judge_sandbox` for sandbox routes; `team_test` when the acting user (or the linked Telegram user) has `memberships.is_team = true`; `real_revoiced` when the owner marked the inbound note as re-voiced (Telegram `/ulang` before forwarding, or the console "Re-voiced by TSL" checkbox) — it propagates to the job and all its versions; `real_user` otherwise.

### 11.7 Observability
- `lib/log.ts`: one JSON line per log `{ts, level, msg, run_id?, workspace_id?, route, ms, code?}` → Vercel logs. No transcript text at `info` level in production.
- `pipeline_runs.timings_ms` per stage; console `/console/settings` → "System" card shows last 20 runs with stage timings and failures for the workspace.
- `GET /api/health` → `{ db: ok, ilmu: ok|fail (GET {ILMU_BASE_URL}/models, cached 60 s; reports whether `ilmu-mini-v3.3`, `ilmu-asr-v4.2`, `ilmu-vision-v1.3` are listed), telegram_webhook: set|unset (getWebhookInfo, cached 5 min), version }` (no secrets). `?deep=1` forces a fresh DB read (keep-warm).
- Vercel Analytics for page views on `/`, `/cuba`, `/bukti` (no PII).

### 11.8 Environment variables (`lib/env.ts` validates at boot)
| Var | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | Supabase URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public | `sb_publishable_…` key (RLS applies). Replaces the legacy anon key (legacy keys are deprecated in early 2027) |
| `SUPABASE_SECRET_KEY` | server | `sb_secret_…` key, bypasses RLS (never in client bundles; replaces legacy service_role) |
| `NEXT_PUBLIC_APP_URL` | public | e.g. `https://setia.vercel.app`, used for quote links, Telegram deep links and keep-warm |
| `AI_PROVIDER` | server | `ilmu` (default) / `openai_compat` / `mock` |
| `ASR_PROVIDER` | server | `ilmu` (default) / `openai_compat` / `mock` |
| `ILMU_BASE_URL` (`https://api.ilmu.ai/v1`), `ILMU_API_KEY` (`sk-…`) | server | ILMU API |
| `ILMU_LLM_MODEL` (`ilmu-mini-v3.3`), `ILMU_ASR_MODEL` (`ilmu-asr-v4.2`), `ILMU_VISION_MODEL` (`ilmu-vision-v1.3`) | server | model ids |
| `FALLBACK_BASE_URL`, `FALLBACK_API_KEY`, `FALLBACK_LLM_MODEL`, `FALLBACK_ASR_MODEL`, `FALLBACK_VISION_MODEL` | server | optional fallback |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` | server | bot |
| `CRON_SECRET` | server | cron auth |
| `SANDBOX_SECRET` | server | HMAC for sandbox tokens |
| `SANDBOX_HOURLY_LIMIT` (5), `SANDBOX_DAILY_LIMIT` (20), `SANDBOX_GLOBAL_DAILY_CAP` (500), `SANDBOX_GLOBAL_PER_MIN` (15) | server | limits |
| `IP_HASH_SALT` | server | IP hashing |
| `DEMO_AV_WORKSPACE_ID`, `DEMO_DAPUR_WORKSPACE_ID` | server | sandbox companies |
| `BUKTI_WORKSPACE_ID` | server | TSL workspace for `/bukti` |
| `LOG_LEVEL` | server | `info` default |
`.env.example` lists all with blank values; no keys in the repo (CI runs `gitleaks`).

### 11.9 Testing and CI (`.github/workflows/ci.yml`)
Jobs on push/PR: `pnpm i --frozen-lockfile` → `pnpm lint` (incl. import boundaries) → `pnpm typecheck` → `pnpm test --coverage` (engine 100% gate; redact, catalogue/prematch, json helper, ops mapping, prompts snapshot tests) → `pnpm build` → Playwright smoke with `AI_PROVIDER=mock ASR_PROVIDER=mock` against a local Supabase (`supabase start` + migrations + seed): (1) `/cuba` sample s1 → answer Standard → total `RM47,900.00`; (2) s4 diff shows `+RM37,390.00`; (3) s7 shows "only 4 are free"; (4) `/q/[token]` renders and accepts; (5) `/bukti` shows zero sandbox contamination after sandbox runs; (6) s5 → `RM7,833.40`, then s6 → `RM8,962.30`. README badge from this workflow.

---

## 12. Build order (maps to the 4–8 Dec timeline; aligned with PRD §9 — PRD wins on dates)

Build days: **Fri 4, Sat 5, Sun 6, Mon 7, Tue 8 Dec 2026**. The task-level plan is `BUILD_PLAN.md`.

| Day | Must finish | Done when |
|---|---|---|
| Fri 4 Dec | Accounts/keys, scaffold, CI, migrations 0001–0004 + RLS test, `scripts/seed.ts`, `lib/domain` Zod, `lib/engine` + T1–T20 green, ILMU adapter (ASR + LLM) smoke-tested, mock provider, first Vercel deploy; **TSL interview + consent + baseline** | `pnpm test` 100% engine coverage; seed loads both demo workspaces; RLS isolation test green; deployed; consent on file |
| Sat 5 Dec | TSL rate card, inventory and rules loaded (incl. SST registration answer); prompts (a)(b)(c), pipeline + SSE, `/api/ingest`, `/api/runs/:id/stream`, Telegram link + voice/audio/document intake + Approve callback, console inbox + job detail, PDF | Owner forwards a voice note on Telegram → draft → Approve → PDF in chat; TSL handles its first real enquiry |
| Sun 6 Dec | Change flow + diff view, payments, capacity + sub-rental draft, brain view, `/cuba` sandbox with switcher + cached samples + rate limits, reply prompt (d), `/bukti`; TSL real usage (≥ 5 enquiries, ≥ 2 change orders); **P0 feature freeze 23:59** | Playwright smoke green; `/bukti` shows TSL numbers |
| Mon 7 Dec | P1 only if P0 stable: audit page, `/q/[token]`, rate-card import, margin card; landing; eval run with TSL labels + README table; bug bash; **video recorded and locked by end of day** | Video ≤ 2:00 uploaded unlisted; eval table in README |
| Tue 8 Dec | Bug fixes only; final smoke; README polish; submit by 10:30 MYT (hard deadline 11:59) | Live URL, repo public, CI badge green, submitted |

**Definition of done for the golden path:** s1 → question → v1 subtotal RM45,000.00 / total RM47,900.00 / deposit RM22,500.00; s4 → v2 diff with balance due RM62,790.00; s7 → clash "12 of 16 … only 4 are free … sub-rent 8"; s5/s6 → caterer v1/v2 RM7,833.40 → RM8,962.30; every step visible in the audit trail with timestamps; no LLM-produced number anywhere in a quote, reply or PDF.
