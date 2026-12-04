# Agent Rules (paste at the top of every prompt — BUILD_PLAN §3.0)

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
