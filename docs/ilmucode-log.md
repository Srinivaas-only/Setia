# ILMUcode usage log (BUILD_PLAN §0 rule 6)

Format: `Bxx | date | prompt summary | files | result`

| Task | Date | Prompt summary | Files | Result |
|---|---|---|---|---|
| B05 | 2026-12-04 | Scaffold Next 15 + TS strict + Tailwind + env schema + docs/specs | package.json, tsconfig.json, next.config.ts, eslint.config.mjs, vitest.config.ts, playwright.config.ts, .env.example, .gitignore, vercel.json, .github/workflows/{ci,keep-warm}.yml, lib/env.ts, app/{layout,page,globals.css}, app/api/{health,cron/daily}/route.ts, lib/db/admin.ts, scripts/check-engine-purity.sh, docs/* | done |
| B12–B24 | 2026-12-04 | Domain schemas, engine (money/pricing/rules/diff/capacity/margin/ambiguities), golden suite T1–T20 | lib/domain/*, lib/engine/* + tests | done |
| B08–B13 | 2026-12-04 | DB migrations + RLS + functions, seed | supabase/*, scripts/seed* | done |
| B25–B34 | 2026-12-04 | AI layer: provider, ILMU adapter, fallback, mock, prompts §6.4–6.8, redaction, CSV import, eval harness | lib/ai/*, lib/privacy/*, fixtures/* | done |
| B36–B43 | 2026-12-04 | DB loaders, pipeline core/answer/change, API routes, approve + PDF, Telegram webhook/handlers/callbacks | lib/pipeline/*, lib/db/*, app/api/*, lib/telegram/* | done |
| B45–B49, B55–B58, B66 | 2026-12-05 | Console: auth shell, inbox, job detail, brain view, diff, ratecard, inventory/settings, feedback marks | app/console/*, components/*, lib/brain/* | done |
| B60 | 2026-12-04 | HMAC sandbox session/state tokens, rate limits, /api/sandbox/session | lib/pipeline/sandbox.ts, lib/ratelimit.ts, app/api/sandbox/session | done |
| B61 | 2026-12-05 | Sandbox run/answer/approve routes (SSE, mock samples + live engine, judge_sandbox events, PDF base64) + MITEC_V1 extraction to lib/domain/mitec.ts | app/api/sandbox/{run,answer,approve}, lib/pipeline/sandbox-run.ts + tests | done |
| B62 | 2026-12-05 | /cuba page: DemoBanner, CompanySwitcher, SampleCards, Recorder, live BrainView, QuestionCard/ApprovePanel/DiffView/CapacityBadges/VersionTimeline, all states | app/cuba/page.tsx, components/sandbox/CubaSandbox.tsx, lib/i18n/{en,ms} | done |
| B63 | 2026-12-05 | Fully cached samples: fixture fields (question/reply/audio_url), zero-ILMU spy test (245 ms s1) | fixtures/sandbox/*, lib/pipeline/__tests__/sandbox-zero-ilmu.test.ts | done |
| B65 | 2026-12-05 | /bukti: aggregateBukti reducer + stats route + ISR page; sandbox/team_test/seed never counted | lib/db/queries/bukti.ts, app/api/bukti/stats, app/bukti/page.tsx + tests | done |
| B76 | 2026-12-05 | /q/[token] branded client page + accept route + quote.viewed + /q/demo-preview sandbox rendering | app/q/[token], app/api/q/[token]/accept, components/quote/AcceptButton | done |
| B77 | 2026-12-05 | Audit trail: /console/audit + CSV export + job AuditTimeline | lib/db/queries/audit.ts, app/console/audit, components/console/AuditTimeline + tests | done |
| B78 | 2026-12-05 | CSV rate-card import: proposal builder, import/confirm routes, ImportReview | lib/ai/ratecard-import.ts, app/api/workspaces/[id]/ratecard/import/**, components/ratecard/* | done |
| B79 | 2026-12-05 | Photo import via ILMU vision (§6.8 prompt, browser downsizing, every row needs_review) | lib/ai/prompts/ratecard-import.ts, extractRatecardFromImage + tests | done |
| B80 | 2026-12-05 | Static landing: Hero, PainStrip, HowItWorks, AIvsCode, OneEngine, Privacy, Footer | app/page.tsx | done |
| B81 | 2026-12-05 | MarginCard in ActionRail (T14 message, non-blocking) | components/console/MarginCard.tsx | done |
| B64 | 2026-12-05 | Playwright e2e golden path; found+fixed CSP hydration bug, sandbox ops-stripping bug, per-line confidence demotion bug; change-run capacity streaming | tests/e2e/sandbox.spec.ts, next.config.ts, lib/pipeline/sandbox.ts, lib/ai/extract.ts, app/api/sandbox/run/route.ts | done (6 passed + 1 DB-guarded skip) |
| B67 | 2026-12-05 | Perf pass: timings (s1 run 1.46 s, approve 1.08 s), bundle (35 kB gz), health 0.44 s | docs/perf.md | done |
| B73 | 2026-12-05 | Security pass: secret/PII greps, FR-14 audit, header checks, /privasi page | tests/security/security-pass.test.ts, app/privasi, docs/security-pass.md | done (16 tests) |
| B75 | 2026-12-05 | README: architecture diagram, eval table, ILMUcode proof, credits, limitations | README.md, docs/ilmucode-log.md | done |

All commits carry the `Built-with: ILMUcode (ilmu-glm-5.3)` trailer —
verify with `git log --grep='Built-with: ILMUcode' --oneline | wc -l`.
