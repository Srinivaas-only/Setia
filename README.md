# Setia

> Anda urus show, Setia urus kertas. · You run the show. Setia runs the paperwork.

Setia is a backstage secretary for service SMEs: the owner forwards a client's messy
voice note (BM, English or rojak) and gets back a priced, itemised quote in under a
minute — priced by the owner's own rules in deterministic code, approved with one tap.

**The AI understands; the code calculates.** ILMU transcribes and extracts; every
RM figure comes from a pure, 100%-unit-tested TypeScript engine.

## Status

Building per `docs/specs/` (Setia.md, STACK.md, PRD.md, TECH_SPEC.md, BUILD_PLAN.md, RESEARCH.md).
Scaffold stage (B05). See `docs/ilmucode-log.md` for task history.

## Setup

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

## Scripts

- `pnpm dev` / `build` / `start` — Next.js
- `pnpm lint` / `typecheck` — ESLint + tsc
- `pnpm test` / `test:coverage` — Vitest (engine gate: 100% coverage)
- `pnpm test:e2e` — Playwright smoke (`AI_PROVIDER=mock`)
- `pnpm seed` / `seed:fixtures` — demo workspaces + engine fixtures
- `pnpm eval` — extraction accuracy harness
- `pnpm purity` — engine purity check (no AI/async/vertical strings in lib/engine)

## Stack

Next.js 15 (App Router, TS strict) · Tailwind + shadcn/ui · Framer Motion ·
Supabase (Postgres + RLS, Auth, Storage) · grammY (Telegram) · ILMU API
(ASR `ilmu-asr-v4.2`, LLM `ilmu-mini-v3.3`, vision `ilmu-vision-v1.3`) ·
@react-pdf/renderer · Vitest · Playwright · Vercel.
