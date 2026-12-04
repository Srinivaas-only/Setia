# ILMU live smoke (B26) — results

Run 2026-12-04T19:55Z with the real `ILMU_API_KEY` (key in `.env.local`,
never in the repo). Script: `npx tsx scripts/ilmu-smoke.ts`.

| Check | Result | Latency | Detail |
|---|---|---|---|
| /v1/models | ok | 215 ms | 11 models: ilmu-mini-v3.3, ilmu-v3.1, bge-m3, ilmu-glm-5.3-flash, ilmu-tts-v2, ilmu-tts-v2.1, ilmu-glm-5.3, ilmu-asr-v4.2, … |
| chat json_schema (ilmu-mini-v3.3) | **accepted** (no fallback) | 295 ms | `{"venue": "MITEC", "pax": 1500}` — schema-strict structured output works |
| ASR ilmu-asr-v4.2 | SKIPPED | — | needs `tests/fixtures/audio/hello.ogg` (record a ≤ 10 s team-voiced note — B59) |
| vision ilmu-vision-v1.3 | SKIPPED | — | needs `tests/fixtures/vision/ratecard-demo.jpg` (photo of a printed demo price list) |

## Findings

1. **json_schema is accepted** by `ilmu-mini-v3.3` — the primary
   structured-output path works; the `json_object` fallback in
   `lib/ai/json.ts` stays as a safety net, unused.
2. Latencies: models list 215 ms, structured chat 295 ms — comfortably
   inside the pipeline budgets (LLM 60 s timeout × 3 attempts).
3. ASR + vision remain untested live pending the two team-recorded fixture
   files (the sandbox never calls them; only custom notes / photo import do).
