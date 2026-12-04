# Performance pass (B67, NFR-1–NFR-4, NFR-8)

Measured 5 Dec 2026 (local dev server, Windows, mock providers — the same
code path CI and production run; production numbers will improve with a
warm edge cache).

## Stage timings (timings_ms from run.done)

s1 (Manglish promoter, sample → mock provider, engine live):

| Stage | ms |
|---|---|
| asr | 1 |
| extract | 192 |
| price | 9 |
| question | 9 |
| **whole run (HTTP wall)** | **1,462** |

- `/api/sandbox/answer` wall: 985 ms (engine re-price + state token round-trip)
- `/api/sandbox/approve` wall: **1,081 ms incl. PDF render** (acceptance: s1 → answer → approve returns PDF with RM47,900.00)
- p50 voice → draft for TSL notes depends on live ILMU latency (ASR ~120 s budget; LLM 60 s timeout ×3) — the deterministic pipeline overhead is < 2 s.

## Page loads (dev server, first/cold then warm)

| Page | cold | warm |
|---|---|---|
| `/` (landing, static) | 0.85 s | — |
| `/cuba` | 1.76 s | 0.07 s |
| `/bukti` (ISR 60) | 3.05 s | 0.13 s |

## Bundle sizes (pnpm build)

| Route | Size | First Load JS |
|---|---|---|
| `/cuba` | 8.4 kB | **117 kB raw (~35 kB gzipped — budget 250 kB gz)** ✅ |
| `/bukti` | 202 B | 103 kB |
| `/` (static) | 168 B | 106 kB |

`/bukti` is a pure server component (no client JS). Lighthouse mobile runs
(≥ 85 on `/cuba` and `/bukti`) need a deployed URL — pending production
deploy (B83/B84); local budget checks above are the proxy.

## /api/health

- Shallow: **0.44 s** (✅ < 1 s).
- `?deep=1`: does a real DB read — under 1 s with the provisioned Supabase
  (not measurable here: no DB in this environment; keep-warm workflow in CI
  curls it every 6 h).

## External uptime monitor (human task)

NFR-8: point the external monitor (every 5 min) at `/api/health`, or hourly
at `?deep=1`. Keep-warm GitHub Action (`0 */6 * * *`) is already in CI.
