# Setia — Full Build Plan (A to Z, zero to submitted)

| | |
|---|---|
| **For** | The student team and their AI coding agent (ILMUcode, `ilmu-glm-5.3`) |
| **Builds** | Setia, as specified in `TECH_SPEC.md` v1.1 and `PRD.md` v1.1 |
| **Window** | **Fri 4 Dec 2026, 05:00 MYT → Tue 8 Dec 2026, 10:30 MYT** (hard deadline 11:59 MYT) |
| **Build days** | Fri 4 · Sat 5 · Sun 6 · Mon 7 · Tue 8 Dec 2026 |
| **Source of truth** | `Setia.md` and `STACK.md` > `PRD.md` > `TECH_SPEC.md` > this plan. If this plan contradicts a spec, the spec wins; fix the plan. |

---

## 0. How to use this plan

1. **One task at a time.** Feed ILMUcode exactly one row of the master table (§2), together with the phase prompt block for that row's phase (§3). Never paste two tasks at once; never let the agent "also do" the next task.
2. **Every task names its specs.** The "Spec refs" column points to `TECH_SPEC.md` sections (written `TECH §5.3`) and PRD requirement ids (`FR-7`, `NFR-12`). The agent must open and read those sections before writing code. If a spec section and the code disagree, the spec wins.
3. **Tests first, never skipped.** For engine and AI-layer tasks the agent writes the failing tests from the spec's expected values first, runs them red, then implements to green. A task is not done while any test is red or skipped (`it.skip`, `.todo`, `--passWithNoTests` are forbidden).
4. **"Done when" is the acceptance check.** A human runs the check (or reads the CI result) before ticking the row. If it fails, re-prompt the same task with the failure output; do not move on.
5. **Commit after every task** with the commit message in the table, plus this trailer on its own line:
   `Built-with: ILMUcode (ilmu-glm-5.3)`
   Push immediately (small, frequent commits are part of the submission evidence: "public repo with history from 1 Dec").
6. **Log ILMUcode usage.** After each AI task, append one line to `docs/ilmucode-log.md`: `Bxx | date time | prompt summary | files | result`. Take one screenshot per day of an ILMUcode session and of the ILMU Console usage page (needed for the README proof).
7. **Human tasks are marked `Human`.** The agent never does them and never fakes their outputs (consent, interviews, real usage, labels, video, submission).
8. **Time slots are targets for two parallel AI tracks** (Track A: engine → pipeline → sandbox; Track B: DB → AI layer → Telegram → console) plus a human track. If you only have one agent session, follow the ID order and use the cut list (§5) at each checkpoint.
9. **Secrets never go into the repo or into a prompt.** Keys live in a password manager, Vercel env vars and local `.env.local` (git-ignored). If the agent asks for a key, give it the variable *name* only.

### Golden numbers (demo data, must match everywhere: tests, UI, PDF, Playwright, video)

| Scenario | Expected |
|---|---|
| s1 → answer "Standard 6m × 3.5m" → **v1** (T1) | Subtotal **RM45,000.00**; SST **RM2,900.00** (6% × RM35,000 equipment = RM2,100 + 8% × RM10,000 crew & transport = RM800); Total **RM47,900.00**; Deposit 50% of pre-SST subtotal **RM22,500.00** |
| v1 with RM22,500 paid | Balance due **RM25,400.00** |
| s4 change order → **v2** (T5/T6) | Subtotal RM80,100.00; SST RM5,190.00 (RM3,654 + RM1,536); Total **RM85,290.00**; Deposit required RM40,050.00; Balance due **RM62,790.00** (diff **+RM37,390.00**) |
| s7 date move to Sat 19 Dec (T10) | "This job needs 12 × Moving head; 12 of 16 are booked (KLCC corporate gala (Client K)) on 19 Dec 2026, so only 4 are free. Sub-rent 8? Est. cost RM1,440.00." |
| s5 kenduri 300 pax (T12) | Subtotal RM7,390.00; SST 6% RM443.40; Total **RM7,833.40**; Deposit 30% of total **RM2,350.02** |
| s6 300 → 350 pax (T13) | Total **RM8,962.30**; Balance due **RM6,612.28**; kitchen `tight` (550 of 600) |
| Not SST-registered (T19) | Total = subtotal = RM45,000.00 |

All SST rates are demo values and flagged "confirm with TSL / accountant" (RESEARCH §6). TSL's real registration status and per-category rates are set in task B50.

---

## 1. Phases

| Phase | Name | Tasks |
|---|---|---|
| P0 | Accounts & keys (human) | B01–B04 |
| P1 | Scaffold, CI, deploy | B05–B07 |
| P2 | Database: migrations, RLS, seed | B08–B13 |
| P3 | Engine (pure TS, tests first) | B14–B24 |
| P4 | AI layer: provider, prompts, eval harness | B25–B31, B33 |
| P5 | Pipeline, SSE, API routes, PDF | B36–B40 |
| P6 | Telegram bot | B34, B41–B44 |
| P7 | Owner console: auth, inbox, job detail, brain, diff, clash, setup screens, feedback | B45–B49, B55–B58, B66 |
| P8 | Real user: TSL consent, interview, data, go-live, usage, evidence (mostly human) | B32, B35a–d, B50–B52, B54, B70, B74 |
| P9 | Sandbox `/cuba` | B59–B63 |
| P10 | Public pages: `/bukti`, `/q`, landing | B65, B76, B80 |
| P11 | P1 features: audit trail, rate-card import, margin | B77–B79, B81 |
| P12 | Quality: fixes, Playwright, performance, security, eval, README, release | B53, B64, B67–B69, B71–B73, B75, B82–B85, B90a |
| P13 | Demo video & submission (human) | B86–B89, B90b |

---

## 2. Master task table

Legend: **Slot** = MYT time target (A/B = AI track, H = human track; `A*`/`B*` = a second agent session running in parallel with the main track, e.g. B12 + B07 alongside B06 → B14). **Owner**: `AI` = ILMUcode does it; `Human` = a person must do it; `AI + Human` = agent writes, a person runs/verifies with real credentials or real users.

### Fri 4 Dec — foundations, engine, AI adapter, TSL consent & interview

| ID | Day/slot | Phase | Task | Depends on | Spec refs | Files touched | Done when | Commit message | Owner |
|---|---|---|---|---|---|---|---|---|---|
| B01 | Fri 05:00–05:45 H | P0 | **ILMU accounts.** Sign in to the ILMU Console, create an org API key (`sk-…`), add PAYG credit, run `curl https://api.ilmu.ai/v1/models -H "Authorization: Bearer $ILMU_API_KEY"`. Install ILMUcode desktop and sign in (if waitlisted: use Cline or Claude Code pointed at ILMU per RESEARCH §1 and document it). Screenshot the Console usage page. | — | RESEARCH §1; TECH §6.1, §11.8 | none (password manager) | `/v1/models` lists `ilmu-mini-v3.3`, `ilmu-asr-v4.2`, `ilmu-vision-v1.3`; ILMUcode opens a session | — | Human |
| B02 | Fri 05:00–05:45 H | P0 | **Supabase.** New free project (region Singapore). Copy URL, `sb_publishable_…`, `sb_secret_…`, DB password. Auth: email magic link on; redirect URL `/auth/callback`. Install Supabase CLI + Docker for `supabase start`. | — | RESEARCH §4; TECH §11.8 | none | Keys stored; `supabase start` runs locally | — | Human |
| B03 | Fri 05:45–06:00 H | P0 | **GitHub.** Create a **public** repo `setia` today (4 Dec, satisfies "created on/after 1 Dec"), MIT licence, Actions on. Invite team. Agree the commit trailer. | — | Setia.md checklist | README.md, LICENSE | Repo is public; first commit dated 4 Dec 2026 | `chore: init repo` | Human |
| B04 | Fri 06:00–06:45 H | P0 | **Vercel + Telegram + secrets.** Vercel project from the repo (Hobby, Node 20, region `sin1`). BotFather: `/newbot`, `/setcommands` (start, baru, kerja, bantuan, ulang). Generate `TELEGRAM_WEBHOOK_SECRET` (letters/digits/`_-` only), `SANDBOX_SECRET`, `IP_HASH_SALT`, `CRON_SECRET` with `openssl rand -hex 32`. Enter **every** TECH §11.8 variable in Vercel (Production + Preview). GitHub repo variable `APP_URL`. | B01–B03 | TECH §11.8 | none (dashboards) | Vercel env list matches `.env.example` names; nothing secret in Git | — | Human |
| B05 | Fri 06:00–07:15 A | P1 | **Scaffold.** Next.js 15 App Router, TS strict, pnpm, Tailwind, shadcn/ui, Framer Motion, lucide-react, Zod, `openai`, grammY, `@react-pdf/renderer`, `@supabase/ssr`. Folder skeleton per TECH §2. `lib/env.ts` (Zod; server/public split; new Supabase key names). `.env.example` (blank values). `.gitignore` incl. `*.ogg *.oga *.opus *.m4a *.mp3 *.wav *.webm` except `public/samples/`. `docs/AGENT_RULES.md` (paste §3.0), `docs/ilmucode-log.md`; copy Setia.md, STACK.md, PRD.md, TECH_SPEC.md, RESEARCH.md, BUILD_PLAN.md into `docs/specs/`. | B03 | TECH §2, §11.3, §11.8; STACK | package.json, tsconfig.json, app/layout.tsx, app/page.tsx, lib/env.ts, .env.example, .gitignore, docs/* | `pnpm dev` serves `/`; `pnpm typecheck` passes; removing one env var makes boot fail with a clear message | `chore: scaffold next15, tailwind, shadcn, env schema` | AI |
| B06 | Fri 07:15–08:30 A | P1 | **Lint, tests, CI.** ESLint `no-restricted-imports` (lib/engine may import only lib/engine + lib/domain; `lib/db/admin` banned in components/** and `'use client'` files). Vitest with coverage thresholds 100% for `lib/engine/**`. Playwright installed. `scripts/check-engine-purity.sh` (fails on `async`, `fetch`, `openai`, `'av'`, `'catering'`, `LED` in lib/engine and lib/pipeline outside fixtures). `.github/workflows/ci.yml`: install → lint → typecheck → test --coverage → purity → build → gitleaks. CI badge in README. | B05 | TECH §2 (import boundary), §4, §11.9 | eslint.config.mjs, vitest.config.ts, playwright.config.ts, scripts/check-engine-purity.sh, .github/workflows/ci.yml, README.md | CI green on GitHub; a test commit adding `import OpenAI from 'openai'` to lib/engine fails CI (then reverted) | `ci: import boundaries, coverage gate, purity check, gitleaks` | AI |
| B07 | Fri 08:45–09:30 A* | P1 | **Deploy + health + keep-warm.** `/api/health` (shallow; `?deep=1` does a DB read; ILMU `/models` check cached 60 s), `/api/cron/daily` stub with `CRON_SECRET` check, `vercel.json` daily cron, `.github/workflows/keep-warm.yml` (`0 */6 * * *`, curl `${{ vars.APP_URL }}/api/health?deep=1`). First production deploy. | B04, B06 | TECH §7.12, §11.7; NFR-8 | app/api/health/route.ts, app/api/cron/daily/route.ts, vercel.json, .github/workflows/keep-warm.yml | `curl $APP_URL/api/health` → 200 JSON, no secrets; manual keep-warm run green | `feat: health endpoint, daily cron, keep-warm workflow` | AI |
| B08 | Fri 07:15–08:30 B | P2 | **Migration 0001.** Exactly TECH §3.1 (incl. `telegram_updates`, `telegram_outbound`, the workspace_id index block, the `setia.allow_purge`-aware `forbid_mutation()`, `memberships.is_team`, 5-value `event_source`). | B05 | TECH §3.1 | supabase/config.toml, supabase/migrations/0001_init.sql | `supabase db reset` runs clean | `feat(db): 0001 init schema` | AI |
| B09 | Fri 08:30–09:30 B | P2 | **RLS + storage.** 0002 with `private.my_workspace_ids()` / `private.has_role()` (security definer, `search_path = ''`, `(select auth.uid())`, `to authenticated`), 0004 buckets + brand policies. | B08 | TECH §3.2, §3.4; RESEARCH §4 | supabase/migrations/0002_rls.sql, 0004_storage.sql | Reset clean; anon `select` on every table returns 0 rows | `feat(db): rls via private helpers, storage buckets` | AI |
| B10 | Fri 09:30–10:15 B | P2 | **DB functions.** `rl_hit`, `next_client_label`, `next_quote_version`, `create_quote_version`, `delete_job`, `delete_workspace` (FR-35); revoke every one from public/anon/authenticated. | B09 | TECH §3.3; FR-35 | supabase/migrations/0003_functions.sql | SQL test: `rl_hit('k',60,2)` → true, true, false; two concurrent `create_quote_version` → v1, v2; `update events …` outside `delete_job` still raises; `delete_job` removes the job, its versions, approvals, events and inbound transcripts; anon cannot execute any of them | `feat(db): rate limiter and atomic quote versions` | AI |
| B11 | Fri 10:15–11:30 B | P2 | **RLS isolation test.** Create users A and B in two workspaces; with the publishable key, A reads 0 rows of B from every table in TECH §3.2 + `pipeline_run_events` + storage; anon reads nothing; A cannot insert into B. Runs in CI with `supabase start`. | B10 | NFR-13; TECH §3.2 | tests/db/rls.test.ts, .github/workflows/ci.yml | `pnpm test:db` green locally and in CI | `test(db): cross-tenant isolation for every table` | AI |
| B12 | Fri 07:15–08:45 A* | P2 | **Domain Zod.** `jobspec`, `ops`, `vertical-config`, `rules-params` (SST: `sst_registered`, `rate_bps_by_category`, `default_rate_bps`, `confirm_note`; minimum `category`; deposit `basis`), `events` (types + sources). Tests for valid/invalid payloads. | B05 | TECH §4.1–4.3, §5.1, §11.6 | lib/domain/*.ts, lib/domain/__tests__/*.test.ts | Tests green; tax params without `sst_registered` rejected | `feat(domain): zod schemas for jobspec, ops, config, rules` | AI |
| B13 | Fri 11:30–13:00 B | P2 | **Seed.** `scripts/seed.ts`: Demo AV Co (29 rate items, 19 inventory items, 2 bookings, 8 rules) and Demo Dapur (12 items, 4 inventory, 1 booking, 5 rules) exactly per TECH §10, RM→sen; TSL shell workspace `team-sound-light`. `pnpm seed` (DB, demo-only reset) and `pnpm seed:fixtures` (writes engine fixtures). | B10, B12 | TECH §10.1, §10.2 | scripts/seed.ts, supabase/seed.sql, lib/engine/__tests__/fixtures/demo-av.ts, demo-dapur.ts | Running seed twice gives identical counts; TSL workspace untouched by reset; `pnpm seed:fixtures` regenerates the B15 fixtures with no semantic diff (engine tests stay green) | `feat(seed): demo av co, demo dapur, tsl shell` | AI |
| B14 | Fri 08:45–09:45 A | P3 | **Engine: money + dates.** Tests first (T15 + date helpers), then `types.ts`, `money.ts`, `dates.ts`. | B12 | TECH §5.1, §5.2; FR-7 | lib/engine/{types,money,dates}.ts, __tests__/money.test.ts | T15 green; 100% coverage on these files | `feat(engine): money and date helpers (T15)` | AI |
| B15 | Fri 09:45–10:45 A | P3 | **Engine: tiers + companions.** First write the typed fixtures `lib/engine/__tests__/fixtures/demo-av.ts` and `demo-dapur.ts` by hand, exactly from TECH §10.1–10.2 (RM → sen; B13 later regenerates them from `scripts/seed.ts`). Tests first (T2 tier asserts, T3 selectTier, T4), then `tiers.ts`, `companions.ts`. | B14 | TECH §5.3 steps 4–5, §10.1, §10.2; FR-7 | lib/engine/{tiers,companions}.ts, __tests__/tiers.test.ts, __tests__/fixtures/demo-av.ts, demo-dapur.ts | T2-tier, T3-tier, T4 green | `feat(engine): tier selection and companion expansion (T2-T4)` | AI |
| B16 | Fri 10:45–12:15 A | P3 | **Engine: core pricing + explanations.** Tests first (T1 line table + LED explanation, T2 amounts, T16 unpriced), then `pricing.ts` steps 1–6, 11, 16–18 and `explain.ts` (EN + BM). | B15 | TECH §5.3, §5.4; FR-7, NFR-7 | lib/engine/{pricing,explain}.ts, __tests__/pricing.test.ts | Listed tests green; pricing twice → deep-equal output | `feat(engine): line pricing and why-this-price strings (T1,T2,T16)` | AI |
| B17 | Fri 12:15–13:30 A | P3 | **Engine: rules part 1.** Tests first (T7 lines, T8 MIN, T9 per_hour, T12 surcharge `SUR:weekend:food`), then multi-day discount, rehearsal, per-category surcharges, minimum charge in `rules.ts`. | B16 | TECH §5.3 steps 7–10; FR-7 | lib/engine/rules.ts, __tests__/rehearsal.test.ts | Listed tests green | `feat(engine): multi-day, rehearsal, surcharge, minimum rules` | AI |
| B18 | Fri 13:30–14:30 A | P3 | **Engine: SST, deposit, balance.** Tests first (T1 totals incl. `tax_lines`, T7/T8/T12 totals, T19 not registered, T20 per-rate rounding), then step 12 (group by rate, round once per group), deposit basis subtotal/total, paid, outstanding, balance, `OVERPAID`. | B17 | TECH §5.3 steps 12–15; FR-8 | lib/engine/rules.ts, pricing.ts, __tests__/pricing.test.ts | T1 total 4,790,000 and deposit 2,250,000; T19, T20 green | `feat(engine): per-category sst, deposit basis, balance due (T19,T20)` | AI |
| B19 | Fri 14:30–15:30 A | P3 | **Engine: applyOps.** Tests first (T5 ops part + v2 totals balance 6,279,000; T13 set_pax; T17 rehearsal re-placement; `DUPLICATE_ITEM`, `COMPANION_ONLY`), then `apply-ops.ts`. | B18 | TECH §5.8, §4.2; FR-15 | lib/engine/apply-ops.ts, __tests__/apply-ops.test.ts | Listed tests green | `feat(engine): apply change ops (T5,T13,T17)` | AI |
| B20 | Fri 15:30–16:45 A | P3 | **Engine: capacity.** Tests first (T10 clash + exact message, T11 tight on rehearsal, T13 kitchen tight/clash), then `capacity.ts`. | B19 | TECH §5.5; FR-17, FR-18 | lib/engine/capacity.ts, __tests__/capacity.test.ts | Message string equals T10 exactly | `feat(engine): capacity and clash check with sub-rent suggestion (T10,T11)` | AI |
| B21 | Fri 16:45–17:45 A | P3 | **Engine: diff.** Tests first (T6 incl. `+RM37,390.00` summary, T13 diff, T18), then `diff.ts`. | B20 | TECH §5.6; FR-16 | lib/engine/diff.ts, __tests__/diff.test.ts | v1 total + Σ changes = v2 total to the sen | `feat(engine): quote diff with totals reconciliation (T6,T18)` | AI |
| B22 | Fri 17:45–18:30 A | P3 | **Engine: margin.** Tests first (T1 margin 7193 bps, T14 message exact), then `margin.ts`. | B21 | TECH §5.7; FR-28 | lib/engine/margin.ts, __tests__/margin.test.ts | T14 message string equal | `feat(engine): margin guardrail and uncharged overtime (T14)` | AI |
| B23 | Fri 18:30–19:30 A | P3 | **Engine: ambiguities.** Tests first (T3 `MISSING_PAX` 4 options, T16 `UNKNOWN_ITEM` options, priority order, `max_questions_per_run`), then `ambiguities.ts`. | B22 | TECH §5.9; FR-10 | lib/engine/ambiguities.ts, __tests__/ambiguities.test.ts | Listed tests green | `feat(engine): deterministic ambiguity detection` | AI |
| B24 | Fri 19:30–20:30 A | P3 | **Engine: golden suite + gate.** `golden.test.ts` running T1–T20 end to end from fixtures; `index.ts` exports + `ENGINE_VERSION`; coverage 100% lines/branches/functions; purity script green. | B23 | TECH §5.10; FR-9, NFR-6 | lib/engine/index.ts, __tests__/golden.test.ts | CI green with 100% engine coverage | `test(engine): golden suite T1-T20, 100% coverage gate` | AI |
| B25 | Fri 13:00–14:30 B | P4 | **AI provider + ILMU adapter.** `provider.ts`, `ilmu.ts` (openai SDK, `baseURL=ILMU_BASE_URL`), `openai-compat.ts`, `mock.ts`. Retries only on 5xx/timeout/429 `rate_limit.exceeded` (honour `Retry-After`); never on 429 `billing.token_quota_exhausted` or 402 `billing.no_allocation`; 50 RPM token bucket; ASR timeout 180 s; `.opus` → `voice.ogg`. Tests with recorded HTTP fixtures (no live calls). | B12 | TECH §6.1; RESEARCH §1; FR-4 | lib/ai/{provider,ilmu,openai-compat,mock}.ts, lib/ai/__tests__/ilmu.test.ts, tests/fixtures/http/* | Tests prove each 429/402 branch and the filename rename | `feat(ai): provider interface, ilmu adapter, fallback, mock` | AI |
| B26 | Fri 14:30–15:15 B | P4 | **ILMU live smoke.** `scripts/ilmu-smoke.ts`: `/models`; chat with `json_schema` (record whether accepted, else `json_object`); ASR on a team-recorded `tests/fixtures/audio/hello.ogg` (≤ 10 s, team voice); vision on a photo of a printed demo price list. A human runs it with the real key and writes results (latency, json_schema support) to `docs/ilmu-smoke.md`. | B25, B01 | TECH §6.1, §6.2; RESEARCH §1 | scripts/ilmu-smoke.ts, docs/ilmu-smoke.md | All four calls succeed; ASR returns text; latencies recorded | `chore(ai): ilmu live smoke script and results` | AI + Human |
| B27 | Fri 15:15–16:30 B | P4 | **JSON helper + catalogue.** `completeJSON` (json_schema → json_object fallback, strip code fences, first `{` to last `}`, Zod, one repair retry, semantic validator hook); `catalogue.ts` (`norm`, `prematch`, `renderCatalogue`). | B25 | TECH §6.2, §6.3 | lib/ai/{json,catalogue}.ts + tests | Fenced JSON parses; "big concert sound for 1.5k pax" prematches `SND-LA-PKG` score 1.0 and pax 1500 | `feat(ai): completeJSON with zod repair, alias prematch` | AI |
| B28 | Fri 16:30–17:30 B | P4 | **Redaction + language spans.** `privacy/redact.ts` (≥ 15 cases incl. false positives "1,500 pax", "6m x 3.5m", "RM45,000"), `lang-words.ts`, `languageSpans()`. | B05 | TECH §11.2, §6.9; FR-6; PRD §6.5 | lib/privacy/redact.ts, lib/ai/lang-words.ts, tests | ≥ 15 redaction tests green | `feat(privacy): pii redaction and bm/en language spans` | AI |
| B29 | Fri 17:30–19:00 B | P4 | **Extraction prompt.** Prompt (a) verbatim, `extract.ts` mapping to `JobSpec` (l1…ln, rehearsal via applyOps, confidence handling, merged ambiguities), fixtures for s1, s2, s3, s5 (`fixtures/sandbox/*.json` extraction outputs), prompt snapshot tests. | B27, B28, B19 | TECH §6.4, §10.3; FR-5 | lib/ai/prompts/extract.ts, lib/ai/extract.ts, fixtures/sandbox/s1,s2,s3,s5.json, tests | Mock provider + s1 fixture → JobSpec equal to `MITEC_V1` minus LED size | `feat(ai): extraction prompt and jobspec mapping` | AI |
| B30 | Fri 19:00–20:15 B | P4 | **Change prompt.** Prompt (b), `change.ts` post-validation (unknown line → item_ref match → reject; add→update rewrite; confidence < 0.6 held as question), fixtures s4, s6, s7. | B29 | TECH §6.5; FR-15 | lib/ai/prompts/change.ts, lib/ai/change.ts, fixtures/sandbox/s4,s6,s7.json, tests | s4 fixture → exactly the 3 expected ops | `feat(ai): change-request prompt and op validation` | AI |
| B31 | Fri 20:15–21:30 B | P4 | **Question + reply prompts.** Prompts (c), (d); validators (ids/order, lengths, `?`; reply placeholders required, money/percent/phone/IC/"Setia" regex rejects); fallback templates EN/BM; placeholder filling from engine output. | B30 | TECH §6.6, §6.7; FR-10, FR-12 | lib/ai/prompts/{question,reply}.ts, lib/ai/{question,reply}.ts, tests | String-match test: every RM in a filled reply equals an engine figure | `feat(ai): question and reply prompts with numeric safety` | AI |
| B32 | Fri 20:30–21:30 A | P8 | **TSL import tooling.** `templates/ratecard/{items,tiers,companions,inventory,rules}.csv` (headers only, in repo) + `scripts/import-tsl.ts --dir <private path>` loading them into the TSL workspace as rate card v1 (incl. SST `sst_registered` + per-category rates, deposit basis). Data files stay **outside** the repo. | B13 | TECH §10, §6.8 (CSV header aliases); PRD J1 fallback, FR-34 | templates/ratecard/*.csv, scripts/import-tsl.ts, tests | Importing the Demo AV data exported to CSV reproduces T1 totals | `feat(seed): csv importer for real rate cards` | AI |
| B33 | Fri 21:30–22:30 A | P4 | **Eval harness.** `scripts/eval-extraction.ts`: runs `fixtures/eval/*.json` through the configured provider, normalises dates/numbers/SKUs, prints per-field accuracy split by language mix and real vs synthetic, writes `docs/eval-results.md`. Seed 5 synthetic fixtures from s1–s7, each flagged `"origin": "synthetic"` (never presented as real TSL data). | B29 | TECH §6.10; PRD §7.3; NFR-5 | scripts/eval-extraction.ts, fixtures/eval/*.json, docs/eval-results.md | `pnpm eval --provider mock` prints a Markdown table | `feat(eval): field-level extraction accuracy harness` | AI |
| B34 | Fri 20:00–20:30 H | P6 | **Telegram shape probe (day-1 test).** `scripts/tg-probe.ts` (agent writes it) calls `getUpdates` with no webhook set; a human forwards (a) a Telegram voice note, (b) a WhatsApp voice note shared into Telegram; record whether each arrives as `voice`, `audio` or `document` and its `mime_type`/`file_name` in `docs/telegram-probe.md` (no audio committed). | B04 | RESEARCH §2; TECH §7.1; FR-1 | scripts/tg-probe.ts, docs/telegram-probe.md | Shapes recorded; handler plan confirmed | `chore(telegram): probe forwarded audio shapes` | AI + Human |
| B35a | Fri 09:00–10:00 H | P8 | **TSL consent (before anything else with TSL).** Explain the hackathon; get **written** consent for recordings, screenshots, business name, testimonial; agree client-data rules (transcripts only, audio deleted, anonymised "Client A", no IC/phone/bank). Store the signed form privately (not in Git). | — | PRD §8 step 1, §6.5; Setia.md "Consent first" | none | Signed consent on file | — | Human |
| B35b | Fri 10:00–11:30 H | P8 | **TSL interview.** Setia.md's 8 questions + PRD §10.2 (esp. Q4: SST registered? rate for equipment rental 6% / crew & technical services 8% / transport; deposit % and basis; rehearsal and multi-day rules; OT). Collect rate card, inventory, current bookings, logo/colours, 2–3 sample replies, 3–5 past enquiries (consented or de-identified). | B35a | PRD §8 step 2, §10.2 | private notes | Every PRD §10.2 question has an answer or "unknown" | — | Human |
| B35c | Fri 11:30–18:00 H | P8 | **Baseline.** Time TSL quoting 2 real enquiries their usual way; record minutes, revisions, errors. | B35b | PRD §8 step 3; G1 | private notes | Two timings recorded → baseline median minutes | — | Human |
| B35d | Fri 21:30–23:30 H | P8 | **Rate card transcription.** Fill the B32 CSV templates with TSL's real items, tiers, companions, inventory, rules, SST status (in a private folder). Mark anything unconfirmed. | B32, B35b | TECH §10; PRD data caveat | private CSVs | CSVs complete; open questions listed for TSL | — | Human |

### Sat 5 Dec — pipeline, Telegram, console, TSL live

| ID | Day/slot | Phase | Task | Depends on | Spec refs | Files touched | Done when | Commit message | Owner |
|---|---|---|---|---|---|---|---|---|---|
| B36 | Fri 21:30–23:00 B (Fri night, so Sat starts unblocked) | P5 | **DB access layer.** `lib/db/server.ts` (cookies, publishable key), `admin.ts` (secret key, server-only), `auth.ts` (`requireUser`, `assertMember`), `load-workspace.ts` (rows → Catalogue/RuleSet/inventory/allocations), `queries/*`, source tagging helper (`team_test` from `memberships.is_team`, `real_revoiced` flag). | B11, B24 | TECH §2 lib/db, §11.1, §11.6 | lib/db/** | Integration test: loading demo-av from local DB + `priceQuote(MITEC_V1)` → T1 totals | `feat(db): workspace loader and auth helpers` | AI |
| B37 | Sat 07:30–09:00 A | P5 | **Pipeline (new job).** `emitter.ts` (DB-backed + SSE), `lib/sse.ts`, `run.ts` + `stages.ts` per TECH §9.3: claim run, ASR, delete audio in `finally`, redact, spans, extract, price, capacity, ambiguities → question or `create_quote_version`; opportunistic purge in `after()`. Integration test with mock provider: s1 → `question` event. | B36, B31 | TECH §9.2, §9.3, §11.3; FR-3, FR-5, FR-10 | lib/pipeline/{run,stages,emitter}.ts, lib/sse.ts, tests | Event order matches TECH §9.2; audio object gone after run (FR-3 test) | `feat(pipeline): new-job run with sse events and audio deletion` | AI |
| B38 | Sat 09:00–10:30 A | P5 | **Pipeline (change + answers).** `decideKind` routing, change flow (prompt b → applyOps), question persistence, `lib/pipeline/answer.ts` (option ops or free text → re-price → next question or new version), diff vs last approved. | B37 | TECH §6.5 routing, §7.4, §7.5; FR-10, FR-15, FR-16 | lib/pipeline/{change,answer}.ts, tests | Mock: s1 + answer Standard → v1 = T1; s4 → v2 balance 6,279,000 and diff event | `feat(pipeline): change orders, question answers, diff events` | AI |
| B39 | Sat 10:30–11:45 A | P5 | **Owner API routes.** `/api/ingest` (4 MB cap, magic bytes, 60/h/workspace), `/api/runs/[runId]/stream` (claim-or-tail, `Last-Event-ID`, 15 s heartbeat, `maxDuration 300`), `/api/jobs/[id]/answer`, `/change`, `/ops` (409 `STALE_VERSION`). Error envelope. | B38 | TECH §7.2–7.5, §11.5; FR-2 | app/api/ingest, runs, jobs/[id]/{answer,change,ops} | `curl` text ingest → stream shows run.started … draft.ready | `feat(api): ingest, run stream, answer, change, ops routes` | AI |
| B40 | Sat 11:45–13:00 A | P5 | **Approve, payments, sub-rental, PDF.** Approve route (reply → PDF → approvals → job → booking/allocations), `/payments` (booking → confirmed when paid ≥ deposit), `/subrental` (templated text). `lib/pdf/QuoteDocument.tsx` (Inter static TTF, hyphenation off, one row per SST group, "Payment details will be sent separately", no IC/phone/bank), `/api/quotes/[id]/pdf`, signed URL 10 min. | B39 | TECH §7.6–7.8, §8.11, §5.5 persisting; FR-11, FR-13, FR-14, FR-18 | app/api/jobs/[id]/{approve,payments,subrental}, app/api/quotes/[id]/pdf, lib/pdf/* | Double-tap approve returns same approval; PDF for T1 shows RM47,900.00 and two SST rows | `feat: approval, branded pdf, payments, sub-rental draft` | AI |
| B41 | Sat 06:00–07:30 B | P6 | **Telegram webhook core.** `lib/telegram/bot.ts`; `/api/telegram/webhook`: constant-time secret check (401), `telegram_updates` insert-on-conflict de-dupe, `bot.handleUpdate`, heavy work only via `after()`, always 200, `maxDuration 300`. `/api/workspaces/[id]/telegram-code`, `/start <code>` linking, unknown-user instructions, `tg:` rate limit. | B36 | TECH §7.1, §7.12, §11.1; FR-1 | lib/telegram/bot.ts, app/api/telegram/webhook/route.ts, app/api/workspaces/[id]/telegram-code/route.ts, tests | Tests: wrong secret → 401; same `update_id` twice → one row, second call does nothing | `feat(telegram): verified, de-duplicated webhook with linking` | AI |
| B42 | Sat 07:30–09:00 B | P6 | **Telegram intake handlers.** `voice`, `audio`, `document` (audio mime or `.opus/.ogg/.oga/.m4a/.mp3/.wav/.webm`), `video_note`, text; 20 MB guard; `.opus` → `audio/ogg`; ack "Diterima — sedang proses… / Received, processing…"; `/baru`, `/kerja`, `/bantuan`, `/ulang`; `telegramEmitter` (draft summary format, question with inline keyboard); record every bot message about a job in `telegram_outbound` so a reply-to routes as a change. | B41, B34 | TECH §7.1; FR-1, FR-10, NFR-4 | lib/telegram/{handlers,format}.ts, tests | Unit tests feed recorded updates of all three shapes → inbound row + run created | `feat(telegram): voice, audio and document intake with fast ack` | AI |
| B43 | Sat 13:00–14:15 B | P6 | **Telegram callbacks.** `ap:`, `qa:`, `sr:`, `jt:{questionId}:{idx}`, `pdf:` (all ≤ 64 bytes, asserted in tests); `answerCallbackQuery` first; approval in `after()` → message 1 reply draft, message 2 PDF via `InputFile`, message 3 link. `scripts/set-telegram-webhook.ts` (with `secret_token`). | B40, B42 | TECH §7.1; FR-11, FR-12, FR-14 | lib/telegram/handlers.ts, scripts/set-telegram-webhook.ts, tests | Test asserts every callback_data ≤ 64 bytes; grep test: sends go only to linked chat ids | `feat(telegram): approve, answer and sub-rental callbacks` | AI |
| B44 | Sat 14:15–15:00 H | P6 | **Telegram E2E on production (team_test).** Run `set-telegram-webhook`, link a team account, forward a WhatsApp voice note (document/.opus) and a Telegram voice note → ack < 3 s → question → tap → draft → Approve → reply + PDF + link. Check Telegram resend does not duplicate. | B43, B39 | FR-1, FR-10, FR-11, NFR-4 | none | Both audio shapes produce a priced draft; ack < 3 s; audio deleted | — | Human |
| B45 | Sat 06:00–07:00 B* | P7 | **Console auth + shell.** `/login` magic link, `/auth/callback`, `middleware.ts` guard, `console/layout.tsx` (nav, workspace switcher), `lib/i18n/{en,ms}.ts` + `lang` cookie toggle. (*run in a second session or before B41.) | B36 | TECH §8.3, §11.1; NFR-10 | app/login, app/auth/callback, middleware.ts, app/console/layout.tsx, lib/i18n/* | Sign in by email → `/console`; signed-out → `/login` | `feat(console): magic-link auth, shell, bm/en toggle` | AI |
| B46 | Sat 11:45–13:00 B | P7 | **Inbox + New note.** `InboxList` with status chips and tabs, Supabase Realtime on `jobs`, empty state with Telegram link; shared `Recorder` (MediaRecorder `isTypeSupported` webm/opus → webm → mp4; 5 min cap; level meter) and New-note sheet (record / upload / paste text → `/api/ingest`). | B45, B39 | TECH §8.3 Inbox; FR-2; NFR-9 | app/console/page.tsx, components/console/InboxList.tsx, components/sandbox/Recorder.tsx | Paste-text note appears in the inbox and opens the job | `feat(console): inbox with realtime and new-note sheet` | AI |
| B47 | Sat 14:15–15:45 B | P7 | **Job detail: quote + approvals.** `JobHeader`, `VersionPicker`, Quote tab (`QuoteTable` grouped, `WhyPopover`, unpriced "Fix"), `TotalsBlock` (SST rows per group, deposit, paid, Balance due before load-out), `ActionRail` (QuestionCard, Approve with disabled reason and warning overrides, Copy reply, Download PDF, Copy client link), `PaymentsCard`. States per TECH §8.3. | B46, B40 | TECH §8.3 Job detail; FR-8, FR-10, FR-11 | app/console/jobs/[id]/page.tsx, components/quote/*, components/console/{JobHeader,ActionRail,PaymentsCard}.tsx | Owner completes J3 + J4 in the browser at 360 px width | `feat(console): job detail, totals, approve rail, payments` | AI |
| B48 | Sat 13:00–14:30 A | P7 | **Brain view components.** `BrainView`, `Waveform` (64 peaks), `TranscriptTyper` (BM teal / EN amber underlines), `SpecChips`, `MatchArrows`, `Receipt` (paper-feed lines, count-ups), `CapacityBadges`, `QuestionCard`; client-side pacing queue with min display times; skippable; `prefers-reduced-motion`. | B37 | TECH §9.1, §9.2; FR-6, FR-19; NFR-11 | components/brain/*.tsx, lib/brain/queue.ts, tests | Storybook-free demo page `/dev/brain` replays the s1 event log in 9–12 s | `feat(brain): animated brain view with paced event queue` | AI |
| B49 | Sat 16:00–17:30 A | P7 | **Brain view integration.** Live brain view in the New-note sheet (SSE via `fetch` + `eventsource-parser`), job Brain tab replay from `pipeline_run_events`, elapsed timer from server `at`. | B48, B47 | TECH §8.3 Brain tab, §9.2; FR-19 | app/console/jobs/[id]/page.tsx, components/brain/BrainView.tsx | Text note in TSL workspace animates through to draft.ready | `feat(console): live and replayed brain view` | AI |
| B50 | Sat 07:00–09:00 H | P8 | **Load TSL data on production.** Run `import-tsl` with the private CSVs; set SST (`sst_registered` and per-category rates exactly as TSL/accountant said; if not registered, `false`), deposit % and basis, brand (logo, colours), tone sample replies, `config.baseline`; create TSL owner login + membership; flag every team member `is_team = true`. | B32, B35d, B36 | TECH §10; FR-8, FR-34; PRD §8 step 4 | none (prod data) | TSL rate card v1 active; `/console` shows TSL workspace | — | Human |
| B51 | Sat 15:45–17:00 H | P8 | **TSL checks 3 test quotes.** Team re-voices 3 TSL-style enquiries (tagged `team_test`); TSL checks each line, SST, deposit; fix rates/rules in the data, never in code. | B50, B44, B47 | PRD §8 step 4; NFR-6 | none | TSL confirms 3 quotes correct (or fixes logged and re-checked) | — | Human |
| B52 | Sat 17:00–18:00 H | P8 | **TSL go-live.** Link TSL owner's Telegram (code/QR), 10-min walkthrough, one-page BM/EN cheat sheet ("forward, tap, approve, copy"); agree daily check-in time; TSL forwards first real enquiry. | B51 | PRD §8 step 5; J2–J4 | docs/tsl-cheatsheet.md (no PII) | First `real_user` quote exists in TSL workspace | `docs: tsl quick-start cheat sheet` | Human |
| B53 | Sat 18:00–21:00 A | P12 | **Fix round 1 (from B44/B51/B52).** Agent fixes the logged bugs one issue per commit, each with a regression test. | B52 | as per bug | as per bug | All logged Sat bugs closed or deferred with reason | `fix: <issue>` (one per bug) | AI |

### Sun 6 Dec — diff, clash, sandbox, /bukti, real usage, P0 freeze

| ID | Day/slot | Phase | Task | Depends on | Spec refs | Files touched | Done when | Commit message | Owner |
|---|---|---|---|---|---|---|---|---|---|
| B54 | Sat 18:00 → Sun 23:59 H | P8 | **Real-usage window.** TSL forwards real enquiries and change orders; team checks in twice daily, logs bugs (no PII), collects TSL's ✓/✗ field marks. Target **≥ 5 real enquiries, ≥ 2 real change orders by Sun 23:59**. If scarce: TSL re-voices recent real enquiries with `/ulang` (`real_revoiced`, disclosed). | B52 | PRD §8 steps 5–7; FR-24 | none | `/bukti` (or SQL) shows ≥ 5 and ≥ 2 `real_user` | — | Human |
| B55 | Sun 06:00–07:30 B | P7 | **Diff view.** `DiffView`, `DiffLine`, `TotalsDelta`; `/console/jobs/[id]/diff?from&to` and Diff tab; red/green **plus** +/− icons; header "v1 (approved …) → v2 (draft)"; Approve v2 footer. | B47, B38 | TECH §8.4, §5.6; FR-16; NFR-11 | components/diff/*, app/console/jobs/[id]/diff/page.tsx | s4 in Demo AV Co shows balance due RM25,400.00 → RM62,790.00 (+RM37,390.00) | `feat(console): red/green change-order diff view` | AI |
| B56 | Sun 07:30–09:00 B | P7 | **Clash view.** Gear & crew tab (gear list, crew call, capacity rows per date with status colours), `CapacityCard`, "Draft sub-rental request" dialog (copy text), Telegram `sr:` uses the same text. | B55, B40 | TECH §8.3 Gear & crew, §5.5; FR-17, FR-18 | components/console/CapacityCard.tsx, app/console/jobs/[id]/page.tsx | s7 shows "only 4 are free … Sub-rent 8?" and the sub-rental text for 8 on 19 Dec 2026 | `feat(console): capacity rows, clash card, sub-rental draft` | AI |
| B57 | Sun 09:00–10:30 B | P7 | **Rate card + rules editor (minimum P0 form).** `ItemsTable` inline edits on a draft card, "Publish vN+1", `RulesForm` with the SST card (registered toggle, % per category, amber "confirm with your accountant" note), deposit % + basis; tiers/companions editable as JSON drawer if time is short. | B47 | TECH §8.6; FR-34, FR-8 | app/console/ratecard/page.tsx, components/ratecard/* | Changing equipment SST 6% → 8% on a draft and publishing re-prices the next quote; old versions unchanged | `feat(console): rate card and rules editor with sst per category` | AI |
| B58 | Sun 10:30–12:00 B | P7 | **Inventory + settings + deletion.** `InventoryTable`, `BookingsCalendar` (used/owned heat), `BookingDialog`; Settings: brand, tone, Telegram code/QR, members with `is_team`, baseline minutes, "System" card (last 20 runs + timings), "Danger zone" delete workspace; job header "Delete job"; `DELETE /api/jobs/[id]` and `DELETE /api/workspaces/[id]` (typed confirmation, Storage cleanup, then `delete_job` / `delete_workspace` RPC). | B57, B10 | TECH §8.7, §8.8, §11.7, §7.12 (data deletion), §3.3; FR-34, FR-35 | app/console/{inventory,settings}/page.tsx, components/inventory/*, app/api/jobs/[id]/route.ts, app/api/workspaces/[id]/route.ts, tests | Adding an external booking changes the next capacity check; deleting a test job removes its versions, transcript, events and PDF object (test) | `feat(console): inventory calendar, bookings, settings, data deletion` | AI |
| B59 | Sun 08:00–09:30 H | P9 | **Record sandbox sample audio.** Team voices s1–s7 scripts (TECH §10.3) on a phone, consent of each speaker noted; export mp3 ≤ 60 s to `public/samples/`; no real client audio ever. | — | TECH §10.3, §11.3; FR-21 | public/samples/s1…s7.mp3 | 7 files ≤ 1 MB each; transcripts match fixtures | `chore(samples): team-voiced sandbox samples` | Human |
| B60 | Sun 06:00–07:15 A | P9 | **Sandbox tokens + limits.** HMAC session/state tokens (`SANDBOX_SECRET`, gzip+base64, ≤ 32 KB, Zod re-validated, re-priced server-side); `/api/sandbox/session`; `lib/ratelimit.ts` keys: IP 5/h + 20/day, global 500/day + 15/min, 60 req/min/IP for cached; `IP_HASH_SALT`. | B36 | TECH §7.9, §11.1, §11.4; NFR-12 | lib/pipeline/sandbox.ts, lib/ratelimit.ts, app/api/sandbox/session/route.ts, tests | Tampered token rejected; 6th live run in an hour → 429 `RATE_LIMITED` | `feat(sandbox): signed state tokens and rate limits` | AI |
| B61 | Sun 07:15–09:00 A | P9 | **Sandbox run/answer/approve.** `/api/sandbox/run` SSE (samples: mock transcript + extraction, **live engine**; custom text/audio: live ILMU, audio in memory only), `needs_state` fixtures (MITEC v1 + RM22,500 paid; Kenduri v1 + RM2,350.02 paid), `/answer`, `/approve` (reply + `pdf_base64` + preview URL); `judge_sandbox` events only. | B60, B40 | TECH §7.9; FR-20–FR-23 | app/api/sandbox/{run,answer,approve}/route.ts, tests | s1 → answer → approve returns PDF with RM47,900.00; no Storage object written | `feat(sandbox): stateless sample and live runs` | AI |
| B62 | Sun 09:00–10:45 A | P9 | **`/cuba` page.** `DemoBanner`, `CompanySwitcher` (Demo AV Co / Demo Dapur, resets state), `SampleCards` (play + send), `Recorder` (60 s) + "Type instead", centre BrainView, right rail (QuestionCard, ApprovePanel, DiffView, CapacityBadges, VersionTimeline), all states incl. `rate_limited`, `mic_denied`; Reset. | B61, B48, B55 | TECH §8.2; FR-20–FR-23; J8; NFR-9 | app/cuba/page.tsx, components/sandbox/* | Logged-out judge flow J8 in ≤ 60 s on a phone | `feat(cuba): sandbox page with company switcher` | AI |
| B63 | Sun 10:45–11:45 A | P9 | **Sample caching complete.** Fill every fixture field (question_output, reply_output, audio_url); `mock` keyed by sha256; cached sample runs make **zero** ILMU calls (asserted by a spy test); s1 full result < 15 s incl. animation. | B62, B59 | TECH §6.1 mock, §10.3; FR-21; NFR-2 | fixtures/sandbox/*.json, tests | Test proves 0 provider calls for samples; timing logged | `perf(sandbox): fully cached sample runs` | AI |
| B64 | Sun 11:45–13:30 A | P12 | **Playwright smoke in CI.** With `AI_PROVIDER=mock ASR_PROVIDER=mock` against `supabase start` + seed: (1) s1 → Standard → `RM47,900.00`; (2) s4 diff `+RM37,390.00`; (3) s7 "only 4 are free"; (4) `/q/[token]` renders + accepts (skip-guard if B76 cut); (5) `/bukti` unchanged after sandbox runs; (6) s5/s6 RM7,833.40 → RM8,962.30. | B62, B65 | TECH §11.9; PRD §7.2 | tests/e2e/*.spec.ts, .github/workflows/ci.yml | CI green including e2e | `test(e2e): golden-path smoke for sandbox, bukti, quote page` | AI |
| B65 | Sun 06:00–07:30 B* | P10 | **`/bukti`.** `queries/bukti.ts` (`real_user` headline; `real_revoiced` separate; `team_test`/`judge_sandbox`/`seed` never counted), `/api/bukti/stats` (s-maxage 60), page with tiles, definitions, N, last-updated, baseline bar, 14-day chart, sandbox excluded count, empty state "Live from 5 Dec 2026". (*second session, or after B58.) | B36 | TECH §7.10, §8.10; FR-24; PRD §7.1 | lib/db/queries/bukti.ts, app/api/bukti/stats/route.ts, app/bukti/page.tsx, tests | Test: sandbox approve and team_test quote leave all TSL numbers unchanged | `feat(bukti): real-usage page with source separation` | AI |
| B66 | Sun 12:00–13:00 B | P7 | **Field-level feedback marks.** ✓/✗ toggles on spec chips and lines (Brain tab + Telegram `/kerja` link), `/api/jobs/[id]/feedback` → `extraction.field_marked` events; feeds `/bukti` accuracy and the eval set. | B49 | TECH §7.8 feedback, §6.10; PRD §7.1 | app/api/jobs/[id]/feedback/route.ts, components/brain/SpecChips.tsx | Marking 3 fields updates `/bukti` accuracy N | `feat(console): field-level accuracy marks` | AI |
| B67 | Sun 13:30–15:00 A | P12 | **Performance pass.** Record stage timings; warm-path checks; ensure `/cuba` JS < 250 kB gz; Lighthouse mobile ≥ 85 on `/cuba` and `/bukti`; `/api/health?deep=1` < 1 s. Human sets up an external uptime monitor (every 5 min) on `/api/health`. | B63, B65 | NFR-1–NFR-4, NFR-8 | as needed, docs/perf.md | p50 voice → draft < 30 s on TSL notes (from `timings_ms`); monitor live | `perf: timings, bundle trims, uptime monitor` | AI + Human |
| B68 | Sun 13:00–18:00 B | P12 | **Fix round 2 (real usage).** Fix bugs from B54 check-ins, one per commit with a regression test. | B52 (runs during B54) | as per bug | as per bug | All P0 bugs closed | `fix: <issue>` | AI |
| B69 | Sun 18:00–23:59 A+B | P12 | **P0 acceptance sweep + freeze.** Walk every P0 FR's Given/When/Then on production in TSL, Demo AV Co and Demo Dapur; fix only failures; tag `p0-freeze` at 23:59. After this, only bug fixes merge. | B64, B68 | PRD §5 (all P0), §9 | as per bug | Checklist in `docs/p0-acceptance.md` all ticked | `chore: p0 acceptance sweep` then tag `p0-freeze` | AI + Human |
| B70 | Sun 16:00–20:00 H | P8 | **Evidence capture with TSL.** Screen-record TSL handling a real enquiry and a real change order (client details hidden); short testimonial (owner or PM); `/bukti` snapshot. Consent re-confirmed on camera. | B52 (runs during B54) | PRD §8 step 6; Setia.md video plan | private video files | Raw footage + testimonial saved | — | Human |

### Mon 7 Dec — P1, eval, README, security, video locked

| ID | Day/slot | Phase | Task | Depends on | Spec refs | Files touched | Done when | Commit message | Owner |
|---|---|---|---|---|---|---|---|---|---|
| B71 | Sun 21:00–Mon 08:00 H | P12 | **TSL eval labels.** TSL (with a team member) marks ground truth per field for 3–5 past enquiries + re-voiced notes; team writes redacted `fixtures/eval/*.json` (`real` vs `synthetic` flagged); total N ≥ 20 with team-recorded notes covering BM, EN, rojak, noisy, vague, change orders. | B52, B33 (runs during/after B54) | PRD §7.3; TECH §6.10 | fixtures/eval/*.json (redacted, no names/phones) | N ≥ 20 fixtures, each reviewed for PII | `test(eval): owner-labelled eval set` | Human |
| B72 | Mon 08:00–09:00 B | P12 | **Eval run.** `pnpm eval --provider ilmu` on the labelled set; Markdown table by field, language mix, real vs synthetic; "asked instead of guessed" counted per PRD §7.3; results to `docs/eval-results.md` and README. | B71 | PRD §7.3; NFR-5 | docs/eval-results.md, README.md | Table committed with N, date, model ids | `docs(eval): extraction accuracy on tsl-labelled set` | AI + Human |
| B73 | Mon 09:00–10:30 B | P12 | **Security pass.** gitleaks on full history; grep for `sb_secret_`, `sk-`, bot token patterns; FR-14 test (only linked owner chat ids are send targets); magic-byte checks; CSP/headers (TECH §11.1); PII grep over fixtures/docs/samples; confirm `lib/db/admin` lint rule; RLS test still green; audio bucket empty after runs; privacy note page `/privasi`. | B69 | TECH §11; PRD §6.5, §6.6; NFR-13 | next.config.ts, app/privasi/page.tsx, tests/security/*.test.ts | All checks pass; findings logged in `docs/security-pass.md` | `chore(security): secrets, pii, headers, isolation pass` | AI + Human |
| B74 | Mon 06:00–08:00 H | P8 | **TSL follow-up.** Second testimonial take if needed; confirm business name/logo usage in video; collect final ✓/✗ marks. | B70 | PRD §8 step 6 | none | Testimonial usable; consent covers every shot | — | Human |
| B75 | Mon 10:30–12:00 B | P12 | **README.** What/why, live URL, `/cuba` 60-second guide, architecture diagram (mermaid from TECH §1), "AI understands, code calculates", setup (`.env.example`, `supabase start`, seed), tests + CI badge + coverage, eval table, `/bukti` explanation (sources), privacy, **ILMUcode usage proof** (screenshots of sessions + Console usage page showing "ILMUcode", `docs/ilmucode-log.md`, commit trailer), **third-party credits** (every npm dependency, shadcn/ui, Inter font licence, lucide), honest limitations (SST rates flagged, fallback provider disclosure). | B72, B73 | Setia.md checklist; TECH §2 README | README.md, docs/architecture.md, docs/img/* | Repo front page answers every judging question | `docs: readme with architecture, eval, ilmucode proof, credits` | AI + Human |
| B76 | Mon 06:00–07:30 A | P10 | **(P1) Branded quote page.** `/q/[token]` (latest approved version, branded, noindex, states active/accepted/superseded/not_found), `/api/q/[token]/accept` (`q:` limit 10/h, ip hash), `quote.viewed` once per IP-hash/day. | B69 | TECH §8.9, §7.8; FR-27 | app/q/[token]/page.tsx, app/api/q/[token]/accept/route.ts, tests | Accept records timestamp; superseded link shows banner | `feat(quote-page): branded client quote page with accept` | AI |
| B77 | Mon 07:30–09:00 A | P11 | **(P1) Audit trail.** `/console/audit` (virtualised events, filters, masked actor, source badges, CSV export without transcripts) + job Audit tab `AuditTimeline` + search "generator" → version + transcript sentence + approval time. | B69 | TECH §8.5, §8.3 Audit; FR-26; J7 | app/console/audit/page.tsx, components/console/AuditTimeline.tsx | J7 dispute lookup takes < 30 s | `feat(audit): workspace audit trail and job timeline search` | AI |
| B78 | Mon 09:00–10:30 A | P11 | **(P1) Rate-card import: CSV.** Upload → `papaparse` with header aliases, `parseRM`, proposal → `ImportReview` (needs_review highlighted, source text) → confirm creates rate card vN+1 (copy-on-write). | B57 | TECH §6.8, §7.11; FR-25; J1 | app/api/workspaces/[id]/ratecard/import/**, app/console/ratecard/import/[importId]/page.tsx, components/ratecard/ImportReview.tsx | Demo CSV → review → confirm → new active version | `feat(ratecard): csv import with review and confirm` | AI |
| B79 | Mon 10:30–11:30 A | P11 | **(P1) Rate-card import: photo.** Browser downsizes to ≤ 2,000 px / ≤ 2 MB; `ilmu-vision-v1.3` extraction prompt; every row `needs_review`; nothing live until confirmed. | B78 | TECH §6.8, §7.11; FR-25 | lib/ai/ratecard-import.ts, components/ratecard/ImportReview.tsx | Photo of a printed demo list → editable table with exact prices | `feat(ratecard): photo import via ilmu vision` | AI |
| B80 | Mon 12:00–13:00 B | P10 | **Landing page.** Hero (tagline BM/EN, CTAs Cuba Setia / Lihat bukti), PainStrip, HowItWorks (muted brain-view loop), AIvsCode, OneEngine toggle, Privacy, Footer (GitHub, video, "Built with ILMU"). Static. | B62 | TECH §8.1 | app/page.tsx, components/landing/* | Lighthouse mobile ≥ 90; no data fetching | `feat(landing): static landing page` | AI |
| B81 | Mon 11:30–12:00 A | P11 | **(P1) Margin card.** `MarginCard` in ActionRail (margin %, floor, uncharged OT sentence); warnings non-blocking. | B69 | TECH §5.7, §8.3; FR-28 | components/console/MarginCard.tsx | T14 scenario shows "8.8% … about RM480.00" | `feat(console): margin guardrail card` | AI |
| B82 | Mon 14:00–18:00 H+A | P12 | **Bug bash with outsiders.** 3 people outside the team do J8 on their phones, logged out, timed; team fixes (bug fixes only, one per commit). | B80 | PRD §7.2 (J8 ≤ 60 s) | as per bug | 3 of 3 finish J8 in ≤ 60 s | `fix: <issue>` | AI + Human |
| B83 | Mon 18:00–19:00 A | P12 | **Uptime + keep-warm verification.** Confirm keep-warm workflow ran ≥ 2 times; daily cron executed; uptime monitor green; Supabase project shows recent activity; document the "through 14 Dec + Finals" plan in README. | B67 | NFR-8; TECH §7.12 | README.md | Evidence screenshots in `docs/img/` | `docs: uptime and keep-warm evidence` | AI + Human |
| B84 | Mon 19:00–20:00 A | P12 | **Release candidate.** Version bump, `CHANGELOG.md` from commits, tag `v1.0.0-rc1`, production deploy from the tag, full Playwright run against production URL with `E2E_BASE_URL` (samples only). | B82 | TECH §11.9 | package.json, CHANGELOG.md | Prod e2e green | `chore(release): v1.0.0-rc1` | AI |
| B85 | Mon 20:00–21:00 A | P12 | **Final docs sweep.** `docs/ilmucode-log.md` complete; `.env.example` matches `lib/env.ts`; README links work; no TODO in user-facing text. | B84 | Setia.md checklist | docs/*, README.md | Link checker passes | `docs: final sweep` | AI |
| B86 | Mon 08:00–10:00 H | P13 | **Video script + storyboard.** Follow Setia.md 1:55 beat sheet; mark every scene "Real TSL usage" or "Demo data"; English subtitles for BM/Manglish; no un-consented voices or client data on screen. | B70 | Setia.md "Demo Video"; PRD §2.1 | private | Script approved by team | — | Human |
| B87 | Mon 10:00–14:00 H | P13 | **Record.** Screen captures (console, Telegram, `/cuba` switcher, diff, clash, audit, `/bukti`) + TSL footage from B70/B74. Use production URL. | B86, B69 | Setia.md video beats | private | All beats captured | — | Human |
| B88 | Mon 14:00–21:00 H | P13 | **Edit.** ≤ 2:00 hard; burned-in English subtitles; scene labels; timer overlay; URL end card; music licence noted. | B87 | Setia.md; PRD §2.1 | private | Duration ≤ 2:00; every scene labelled | — | Human |
| B89 | Mon 21:00–23:59 H | P13 | **Upload + lock.** Upload unlisted; open in a logged-out/incognito browser on phone and laptop; add link to README; **video locked at 23:59**. | B88 | Setia.md checklist | README.md | Plays logged out; link in README | `docs: add demo video link` | Human |

### Tue 8 Dec — submit

| ID | Day/slot | Phase | Task | Depends on | Spec refs | Files touched | Done when | Commit message | Owner |
|---|---|---|---|---|---|---|---|---|---|
| B90a | Tue 06:00–08:00 A+H | P12 | **Final smoke on production.** Golden path in all three workspaces (TSL with a team_test note, Demo AV Co, Demo Dapur); `/cuba` on phone logged out; `/bukti` real numbers unchanged by tests; CI green on `main`; gitleaks full history clean; Supabase active; tag `v1.0.0`. | B84, B89 | PRD §7.2; §7 of this plan | none / tag | All §7 checklist items ticked | `chore(release): v1.0.0` | AI + Human |
| B90b | Tue 08:00–10:30 H | P13 | **Submit.** Fill the submission form (live URL, repo URL, video URL, real-user proof, ILMUcode usage), double-check against §7, submit **by 10:30 MYT** (hard deadline 11:59). Screenshot the confirmation. Keep everything running through 14 Dec and Finals. | B90a | Setia.md checklist; PRD §7.2 | none | Submission confirmation screenshot saved | — | Human |

**Task count: 94 rows** (B01–B89 with B35 split into B35a–d, plus B90a–b), of which 62 AI, 10 AI + Human, 22 Human.

---

## 3. Prompts for the AI agent (ready to paste)

### 3.0 Agent rules — paste at the top of EVERY prompt (also saved as `docs/AGENT_RULES.md`)

```
You are building Setia. Read docs/AGENT_RULES.md, then the spec sections named in the task.
Specs live in /docs/specs: Setia.md, STACK.md, PRD.md, TECH_SPEC.md, RESEARCH.md, BUILD_PLAN.md.
Priority if they disagree: Setia.md/STACK.md > PRD.md > TECH_SPEC.md > BUILD_PLAN.md. Stop and tell me about any conflict.

HARD CONSTRAINTS
1. Stack is fixed (STACK.md): Next.js 15 App Router, TypeScript strict, Tailwind + shadcn/ui, Framer Motion,
   Supabase (Postgres + RLS, Auth, Storage), grammY, @react-pdf/renderer, Vitest, Playwright, pnpm. No new frameworks.
2. Money is integer sen everywhere (number in TS, bigint in Postgres). Percentages are basis points. Never floats for money.
   Only percentage steps round, half-up away from zero, via lib/engine/money.ts.
3. lib/engine is pure, synchronous TypeScript. It imports only lib/engine/** and lib/domain/**. No AI, no DB, no fetch,
   no Next.js, no async, no vertical-specific strings ('av', 'catering', 'LED').
4. Every external input (HTTP body, LLM output, Telegram update, env var, state token) is validated with Zod.
   LLM output: strip code fences, parse, Zod, semantic checks in code. The LLM never produces a price, total or date check.
5. Tests first for engine and AI-layer code: write the failing tests with the exact expected values from TECH_SPEC,
   run them red, implement, run green. Never skip, delete or weaken a test to pass. 100% coverage on lib/engine.
6. No secrets in the repo or in code: read them from lib/env.ts. Supabase keys are NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
   (sb_publishable_) and SUPABASE_SECRET_KEY (sb_secret_). ILMU: ILMU_BASE_URL=https://api.ilmu.ai/v1, ILMU_API_KEY,
   ILMU_LLM_MODEL=ilmu-mini-v3.3, ILMU_ASR_MODEL=ilmu-asr-v4.2, ILMU_VISION_MODEL=ilmu-vision-v1.3.
7. Privacy: no IC numbers, phone numbers, bank details or personal names stored, logged or rendered. Redact transcripts
   before storing. Delete raw audio right after ASR. Never write sandbox audio anywhere. Never commit audio except
   public/samples/ (team-voiced).
8. Setia never messages a client. Telegram sends go only to linked owner chat ids.
9. Route handlers: runtime 'nodejs'; error envelope { error: { code, message, message_ms?, retry_after_s? } };
   Cache-Control no-store unless the spec says otherwise.
10. Do exactly the one task given. List the files you changed, the commands you ran and their output, then propose the
    commit message from the plan with the trailer "Built-with: ILMUcode (ilmu-glm-5.3)".
```

### 3.1 Single-task wrapper (use with every row)

```
[paste §3.0 Agent rules]
[paste the phase block below]

TASK B__ — <task text from the table>
Depends on: <ids>   (already done and committed)
Read first: <Spec refs column>
Files you may touch: <Files touched column> (ask before touching others)
Done when: <Done when column>
Run: pnpm lint && pnpm typecheck && pnpm test   (plus the task's own check)
Commit message: <from the table> + trailer
```

Phase blocks for AI tasks that sit in human-led phases: B32 → use §3.3 (P2); B34 → §3.7 (P6); B53/B68 fix rounds → §3.11.

### 3.2 Phase P1 — Scaffold, CI, deploy (B05–B07)

```
Phase P1: scaffold and CI for Setia.
Read TECH_SPEC §2 (repository structure and import boundary), §11.8 (environment variables), §11.9 (CI), §7.12 (cron, keep-warm),
RESEARCH §3 (Vercel limits) and §4 (Supabase keys, pause after 7 idle days).
- Create the exact folder skeleton of TECH_SPEC §2 with placeholder index files so later tasks only fill files in.
- lib/env.ts: one Zod schema for every variable in TECH_SPEC §11.8; export serverEnv (throws if imported client-side) and publicEnv.
  .env.example lists the same names with empty values. Nothing real in any committed file.
- ESLint: no-restricted-imports for lib/engine (only lib/engine/**, lib/domain/**) and for lib/db/admin (forbidden in components/** and 'use client').
- Vitest coverage thresholds: lib/engine/** 100% lines, branches, functions, statements.
- CI: pnpm install --frozen-lockfile, lint, typecheck, test --coverage, scripts/check-engine-purity.sh, build, gitleaks.
- Vercel Hobby only allows daily crons: vercel.json has ONE daily cron to /api/cron/daily. Keep-warm is a GitHub Actions schedule every 6 h.
Do not add features beyond the task.
```

### 3.3 Phase P2 — Database, RLS, seed (B08–B13)

```
Phase P2: Supabase schema, row-level security and seed data.
Read TECH_SPEC §3.1–3.4 (SQL is normative: copy it, do not redesign), §10.1–10.2 (seed data, all prices are demo values),
RESEARCH §4 (RLS performance and security pattern).
- Migrations are plain SQL in supabase/migrations, applied in order; `supabase db reset` must run clean after each task.
- RLS: helpers in schema private, SECURITY DEFINER, set search_path = '', fully-qualified table names, (select auth.uid()),
  policies `to authenticated`, workspace_id indexed. anon has no policies. Writes to jobs/quotes/events etc. only via the
  secret-key server client after assertMember().
- quote_versions, approvals and events are append-only (triggers). The only bypass is `set local setia.allow_purge = 'on'`,
  used solely inside delete_job / delete_workspace (FR-35) and the demo-only seed reset. Seed reset touches demo workspaces only.
- scripts/seed.ts is the single source of truth: it writes the DB AND lib/engine/__tests__/fixtures so tests never drift.
  Convert RM to sen with integer maths (parse strings, never parseFloat * 100).
- The RLS test must sign in as real users with the publishable key; never use the secret key in that test except for setup.
```

### 3.4 Phase P3 — Engine (B14–B24)

```
Phase P3: the pricing engine in lib/engine. This is the product's trust core.
Read TECH_SPEC §5 completely (types, pricing steps 1–18 in exact order, rounding rules, explanations, capacity, diff,
margin, applyOps, ambiguities, unit tests T1–T20) and §4 (domain types).
Method for every task:
1. Write the tests named in the task first, with the exact expected numbers and strings from TECH_SPEC §5.10. Run: red.
2. Implement the minimum to make them green. Run: green. Then add branch tests until coverage for touched files is 100%.
Rules:
- Pure, synchronous, deterministic. Same input → byte-identical output. No Date.now(), no Math.random(), no I/O.
- Integer sen; multiply before divide; round only in percentage steps via applyBps/roundHalfUp.
- SST: rules.tax has sst_registered and rate_bps_by_category (+ default_rate_bps). Group taxable lines by rate and round
  once per rate group. Not registered → no tax lines, total = subtotal. Deposit basis 'subtotal' means pre-SST.
- Surcharge lines are emitted per category (key SUR:<id>:<category>) and MIN lines carry minimum.category, so every line
  has a real category for SST.
- No vertical logic: everything AV- or catering-specific is data in fixtures.
- Never throw for data problems: return unpriced lines and warnings.
Golden numbers to protect: T1 subtotal 4,500,000, tax 290,000, total 4,790,000, deposit 2,250,000; T5 total 8,529,000,
balance 6,279,000; T6 summary "+RM37,390.00"; T12 total 783,340; T13 total 896,230 balance 661,228.
```

### 3.5 Phase P4 — AI layer, prompts, eval (B25–B33)

```
Phase P4: AI layer in lib/ai. The AI understands; the code calculates.
Read TECH_SPEC §6 (all), RESEARCH §1 (verified ILMU facts) and §3 (audio).
ILMU facts you must use (do not guess others):
- OpenAI-compatible: use the `openai` npm SDK with baseURL=ILMU_BASE_URL (https://api.ilmu.ai/v1), apiKey=ILMU_API_KEY.
- Chat model ilmu-mini-v3.3 (extraction, change ops, questions, replies). Vision ilmu-vision-v1.3 (rate-card photos).
- ASR: POST /v1/audio/transcriptions, model ilmu-asr-v4.2, multipart file; ogg/opus and webm accepted as-is (NO ffmpeg);
  omit `language` (code-switching); pass `prompt` with workspace item names/aliases; client timeout 180 s.
- response_format json_schema (fallback json_object). JSON mode ≠ schema: always strip code fences, parse, Zod-validate,
  one repair retry, then semantic checks in code. temperature 0 (0.4 for reply). reasoning_effort 'low'.
- 60 RPM per model per org. Retry 5xx/timeouts and 429 with x-ilmu-error-code=rate_limit.exceeded (respect Retry-After).
  Never retry 429 billing.token_quota_exhausted or 402 billing.no_allocation → PROVIDER_QUOTA_EXHAUSTED.
Rules:
- Prompts are copied verbatim from TECH_SPEC §6.4–6.8; fill only the {{…}} slots in code. Snapshot-test the rendered prompts.
- The LLM never outputs prices, totals or percentages. Replies use placeholders filled by code from engine output.
- Tests use recorded HTTP fixtures or the mock provider; CI never calls ILMU. Live checks only in scripts/ run by a human.
- Never log prompt bodies or transcripts at info level.
```

### 3.6 Phase P5 — Pipeline, SSE, API routes, PDF (B36–B40)

```
Phase P5: pipeline and owner API.
Read TECH_SPEC §1 (runtime notes), §7.2–7.8, §9.2–9.3, §11.3, §11.5, §8.11, RESEARCH §3 (after(), Vercel limits) and §5 (react-pdf).
- runPipeline follows TECH_SPEC §9.3 exactly; emit the typed events of §9.2 in the stated order; persist events for owner runs.
- Audio: download from audio-temp, transcribe, delete in finally (success or failure), set audio_deleted_at, event audio.deleted.
- Routes that may run ASR or any LLM call export maxDuration = 300 (exact list in TECH_SPEC §1). Bodies > 4 MB are rejected (Vercel 4.5 MB limit).
- Approve is idempotent (unique approval per version). quote_versions are immutable; edits create vN+1.
- PDF: Node runtime, @react-pdf/renderer (on Next's default serverExternalPackages list), Inter static TTF weights registered
  from public/fonts, hyphenation callback w => [w], one totals row per SST rate group, "Payment details will be sent separately",
  no IC/phone/bank fields, branded as the workspace (no Setia branding unless brand.show_powered_by).
- source on every row/event comes from server code (real_user / real_revoiced / team_test / judge_sandbox / seed), never from input.
```

### 3.7 Phase P6 — Telegram (B41–B44)

```
Phase P6: Telegram bot with grammY over a Next.js route handler.
Read TECH_SPEC §7.1, §11.1, §11.4 and RESEARCH §2 (Telegram facts) and docs/telegram-probe.md (B34 result).
- Webhook order: constant-time check of X-Telegram-Bot-Api-Secret-Token (401 on mismatch) → insert update_id into
  telegram_updates ON CONFLICT DO NOTHING (no row → return 200, do nothing) → bot.handleUpdate → return 200.
- Handlers do only fast work and schedule ASR/LLM/PDF with after() from next/server. Never await ASR in the request.
- Accept voice, audio, and document with audio/* mime or .opus/.ogg/.oga/.m4a/.mp3/.wav/.webm names (forwarded WhatsApp notes);
  normalise .opus to audio/ogg; reject > 20 MB politely.
- Ack within 3 s: "Diterima — sedang proses… / Received, processing…".
- callback_data ≤ 64 bytes (test it); always answerCallbackQuery first. Send PDFs as InputFile buffers.
- The bot only ever messages linked owner chat ids. Unknown users get linking instructions and nothing is processed.
```

### 3.8 Phase P7 — Owner console (B45–B49, B55–B58, B66)

```
Phase P7: owner console UI.
Read TECH_SPEC §8 (screen specs) and §9 (brain view), PRD NFR-9–NFR-11.
- Mobile-first (360 px), tap targets ≥ 44 px, shadcn/ui components, lucide icons, no emoji characters in UI.
- All strings in lib/i18n/{en,ms}.ts; BM/EN toggle via cookie.
- Money right-aligned, tabular numerals, formatted only by formatRM from lib/engine/money.ts. Never compute money in components:
  render engine output (QuoteResult, QuoteDiff, CapacityReport) as-is.
- Diffs use colour AND +/− icons; animations respect prefers-reduced-motion and are skippable.
- Client components read via the publishable-key Supabase client (RLS); writes that need the secret key go through API routes.
- Every state listed in TECH_SPEC §8 for the screen exists (loading, empty, error, stale, etc.).
```

### 3.9 Phase P9 — Sandbox `/cuba` (B60–B63)

```
Phase P9: public no-login sandbox.
Read TECH_SPEC §7.9, §8.2, §10.3, §11.1 (tokens), §11.4 (limits), PRD FR-20–FR-23, NFR-2, NFR-12, J8.
- Stateless: HMAC-signed session and state tokens; re-validate with Zod and re-price server-side; never trust client totals.
- Sample notes use cached transcripts/extractions (mock provider) and make ZERO ILMU calls; the engine runs live on demo data.
- Live record/type: ILMU calls, audio kept in memory only, never stored; limits 5/h + 20/day per IP hash,
  global 15/min + 500/day; friendly 429 with "samples still work".
- Every sandbox event is source='judge_sandbox' in the demo workspace and never touches TSL data or /bukti numbers.
- "Demo data" badge on every sandbox screen. Company switcher resets state.
```

### 3.10 Phase P10/P11 — Public pages and P1 features (B65, B76–B81)

```
Phase P10/P11: /bukti, /q/[token], landing, audit trail, rate-card import, margin card.
Read TECH_SPEC §7.10, §7.11, §8.1, §8.5, §8.9, §8.10, §6.8 and PRD FR-24–FR-28.
- /bukti counts only real_user (headline) and shows real_revoiced separately with a disclosure; team_test, judge_sandbox
  and seed never count. Every tile shows definition, N and last-updated. Never seed metrics.
- /q pages: unguessable 22-char tokens, noindex, branded as the business, latest approved version only.
- Rate-card import: nothing is used for pricing until the owner confirms; confirm creates a new rate card version
  (copy-on-write). CSV is parsed deterministically; photos go to ilmu-vision-v1.3 after the browser downsizes them (≤ 2 MB).
- P1 work only starts after the P0 freeze tag exists and CI is green.
```

### 3.11 Phase P12 — Quality: tests, security, performance, eval, README (B53, B64, B67–B69, B72–B75, B82–B85)

```
Phase P12: quality and evidence.
- Bug fixes: reproduce with a failing test first, fix, keep one bug per commit "fix: <issue>". No feature work after p0-freeze.
- Playwright smoke uses AI_PROVIDER=mock and asserts the golden numbers in BUILD_PLAN §0.
- Security: gitleaks on full history, grep for key patterns (sk-, sb_secret_, bot tokens), PII grep across fixtures,
  docs and samples, FR-14 send-target test, RLS test, CSP and headers from TECH_SPEC §11.1.
- Eval: report N, date, model ids and split by language mix and real vs synthetic. Do not tune prompts on the test set
  after the run without re-running and saying so.
- README must include: architecture diagram, eval table, CI badge, how ILMUcode was used (screenshots + log), and
  third-party credits for every dependency, font and template.
```

---

## 4. Critical path

```
B01-B04 accounts ─► B05 scaffold ─► B06 CI ─► B12 domain ─► B14…B24 engine (100%) ─┐
B08-B11 DB + RLS ─► B13 seed ───────────────────────────────────────────────────────┤
B25 ILMU adapter ─► B26 live smoke ─► B27-B31 prompts ──────────────────────────────┤
                                                                                    ▼
                         B36 DB layer ─► B37-B38 pipeline ─► B39 routes ─► B40 approve + PDF
                                                                                    │
                     B41-B42 Telegram intake ───────────────► B43 callbacks ─► B44 E2E
                                                                                    │
B35a consent ─► B35b interview ─► B35d CSVs ─► B50 TSL data ─► B51 checks ─► B52 GO-LIVE (Sat 18:00)
                                                                                    │
                                                  B54 real usage ≥5 + ≥2 (Sun 23:59) ─► B70 footage
                                                                                    │
     B60-B63 sandbox ─► B64 e2e ─► B69 P0 freeze ─► B86-B89 video locked (Mon 23:59) ─► B90b SUBMIT (Tue 10:30)
```

The two things that cannot be recovered late are **TSL go-live by Sat evening** (the 30% real-user criterion needs days of usage) and the **engine** (everything prices through it). Protect both over everything else.

---

## 5. Cut list (what to drop, in order, at each checkpoint)

Never cut: engine tests and 100% coverage; RLS + isolation test; consent; audio deletion and PII redaction; Telegram secret check and de-dupe; sandbox caching and rate limits; `/bukti` source separation; secrets hygiene; the "Demo data" / "Real TSL usage" labels.

### Checkpoint Sat 12:00 — "Can a text note become a priced draft in the TSL workspace on production?"
Go if: B39 routes work on prod with a pasted-text note; webhook verified + de-duped (B41); TSL data loaded (B50).
If behind, cut in this order until back on schedule:
1. B79 photo rate-card import (P1).
2. B78 CSV import UI (keep `scripts/import-tsl.ts`).
3. B81 margin card (engine still computes it; just don't render).
4. B77 audit page (keep the job Audit tab as a plain list).
5. B57 rate card editor → only the SST/deposit rules form; items edited via CSV re-import.
6. B58 bookings calendar → table only.
7. B46 web recorder → paste text + upload file only (Telegram remains the voice channel).

### Checkpoint Sun 18:00 — "Golden path + sandbox demoable?"
Go if: Telegram J2–J4 working for TSL; ≥ 3 real enquiries in; `/cuba` s1, s4, s7, s5, s6 run from cache < 15 s; diff and clash visible.
If behind, cut in this order:
1. B76 `/q/[token]` page (send PDF only; drop Telegram message 3).
2. B80 landing → a static hero on `/` linking to `/cuba` and `/bukti`.
3. B48 brain view polish: drop `MatchArrows` and waveform; keep transcript → chips → receipt.
4. Sandbox record-your-own → "Type instead" only (no live audio); keep samples.
5. Samples s2 and s3 (keep s1, s4, s5, s6, s7).
6. BM UI toggle → English UI with BM client-facing outputs only.
7. If real usage is short: start the disclosed `real_revoiced` fallback now (PRD §8 step 7), do not wait.

### Checkpoint Mon 12:00 — "Evidence ready?"
Go if: P0 freeze tag exists; eval table committed; README draft; TSL footage captured.
If behind:
1. All remaining P1 (B76–B81) are dropped; no new code except fixes.
2. Eval: report the N you have (≥ 10 minimum) with the gap stated honestly; no synthetic padding presented as real.
3. Video: replace any missing real-usage beat with demo data clearly labelled "Demo data"; never relabel demo as real.
4. README: keep architecture, eval, ILMUcode proof, credits, setup; drop extended docs.

---

## 6. Checkpoints and go/no-go gates

| Gate | When | Concrete checks (all must pass) | If NO-GO |
|---|---|---|---|
| G0 Accounts | Fri 07:00 | `/v1/models` lists the 3 ILMU models; Supabase keys work (`supabase link`); repo public; Vercel env complete; bot token valid (`getMe`) | Fix before any code; if ILMUcode is waitlisted, use Cline/Claude Code on ILMU and document it |
| G1 Foundations | **Fri 23:59** | CI green; `lib/engine` 100% coverage with T1–T20; RLS isolation test green; `/api/health` live; `scripts/ilmu-smoke.ts` succeeded for chat JSON + ASR (ogg) + vision; Telegram probe documented; **TSL consent signed**; TSL interview done; baseline ≥ 1 timing; TSL CSVs drafted | Engine late → Track B pauses UI and pairs on engine. ILMU ASR failing → set `ASR_PROVIDER=openai_compat` fallback, disclose in README. No consent → escalate today; without consent there is no real-user proof |
| G2 Midday Sat | **Sat 12:00** | Text note → draft in TSL workspace on prod; Telegram webhook 401 on bad secret, de-dupes resend; TSL rate card v1 active with SST set per TSL's answer | Apply Sat 12:00 cut list |
| G3 TSL live | **Sat 23:59** | J2–J4 end to end on Telegram on prod (voice + forwarded `.opus` document); ack < 3 s; audio deleted after ASR; TSL handled ≥ 1 real enquiry; Approve → reply + PDF in chat | Sun morning becomes TSL-unblock only; sandbox starts at 10:00 instead of 06:00 |
| G4 Demoable | **Sun 18:00** | `/cuba` cached samples < 15 s; s1 RM47,900.00, s4 +RM37,390.00, s7 "only 4 are free", s5/s6 RM7,833.40 → RM8,962.30; diff + clash in console; ≥ 3 real enquiries; `/bukti` live | Apply Sun 18:00 cut list |
| G5 P0 freeze | **Sun 23:59** | ≥ 5 real enquiries + ≥ 2 real change orders (`real_user`); Playwright smoke green in CI; every P0 FR ticked in `docs/p0-acceptance.md`; tag `p0-freeze` | Use disclosed `real_revoiced` for the shortfall; keep fixing P0 only, skip all P1 |
| G6 Evidence | **Mon 12:00** | Eval table committed (N stated); README draft with architecture + ILMUcode proof; security pass done; TSL footage + testimonial captured | Apply Mon 12:00 cut list |
| G7 Video lock | **Mon 23:59** | Video ≤ 2:00, English subtitles, every scene labelled, uploaded unlisted, plays logged out; link in README | Ship the best cut at 23:59; no re-edits after Tue 06:00 |
| G8 Submit | **Tue 10:30** | Every §7 checklist item ticked; submission confirmation screenshot | Hard deadline 11:59 — submit what exists by 10:30 regardless |

---

## 7. Final pre-submission checklist (mapped to the hackathon rules)

| # | Rule / requirement | Check | Evidence | Owner |
|---|---|---|---|---|
| 1 | **Live URL** works for judges | Production URL loads `/`, `/cuba`, `/bukti` logged out on phone + laptop; `/cuba` J8 ≤ 60 s; `/api/health` green | URL in form + README | Human |
| 2 | Live through judging | Keep-warm workflow ran in the last 6 h; daily cron ran; uptime monitor green; Supabase not paused; ILMU credit topped up for ≥ 1 week | `docs/img/uptime.png` | Human |
| 3 | **Public GitHub repo** | Repo is public; default branch `main`; CI badge green | Repo URL | Human |
| 4 | **History from 1 Dec** | Repo created 4 Dec 2026 (≥ 1 Dec); all product code committed 4–8 Dec in small commits; no squashed history; no imported pre-written code | `git log --reverse` first commit date | Human |
| 5 | ILMUcode used to build | README section with ILMUcode session screenshots, Console usage page showing "ILMUcode", `docs/ilmucode-log.md`, commit trailer `Built-with: ILMUcode (ilmu-glm-5.3)` | README | Human |
| 6 | ILMU used in the product | README states ASR `ilmu-asr-v4.2`, LLM `ilmu-mini-v3.3`, vision `ilmu-vision-v1.3`; fallback provider disclosed if it was ever switched on | README | Human |
| 7 | **Video ≤ 2:00** | Duration ≤ 2:00; English subtitles; every scene labelled "Real TSL usage" or "Demo data"; unlisted; plays logged out | Video URL | Human |
| 8 | **Real user proof** | `/bukti` shows `real_user` numbers (≥ 5 enquiries, ≥ 2 change orders) with any `real_revoiced` disclosed; TSL screen recording in video; testimonial | `/bukti` + video | Human |
| 9 | **Consent** | Signed TSL consent (recordings, screenshots, name, testimonial) on file; every voice in video and samples consented | Private file; README statement | Human |
| 10 | **No PII** | No IC numbers, client phone numbers, bank details or client names in repo, fixtures, `/bukti`, PDFs, video; transcripts redacted; no real client audio in Git | `docs/security-pass.md` | AI + Human |
| 11 | **No keys** | gitleaks clean on full history; `.env.example` has empty values; Vercel holds the secrets; no keys in screenshots/video | CI gitleaks job | AI + Human |
| 12 | Third-party credits | README lists libraries, shadcn/ui, fonts (Inter OFL), icons, any template, music licence | README | AI |
| 13 | Architecture + eval + tests | README has architecture diagram, eval table, engine 100% coverage, Playwright smoke | README | AI |
| 14 | Numbers trustworthy | Golden numbers (§0) match in UI, PDF, Telegram and video; SST rates labelled "confirm with accountant" | Playwright run | AI |
| 15 | **Submit by 10:30 MYT Tue 8 Dec** | Form submitted; confirmation screenshot saved (hard deadline 11:59 MYT) | Screenshot | Human |
