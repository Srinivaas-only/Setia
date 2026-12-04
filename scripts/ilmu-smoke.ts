/**
 * scripts/ilmu-smoke.ts — B26. Live ILMU smoke test (HUMAN-RUN).
 *
 * A human with the real ILMU_API_KEY runs:
 *   ILMU_API_KEY=sk-... npx tsx scripts/ilmu-smoke.ts
 *
 * It performs four checks (TECH §6.1 / B26):
 *   1. GET /v1/models                       — connectivity + model list
 *   2. chat completions with json_schema    — record accepted vs fallback
 *      (falls back to json_object; result recorded either way)
 *   3. ASR on tests/fixtures/audio/hello.ogg (≤ 10 s, team voice)
 *   4. vision on a photo of a printed demo price list
 *      (tests/fixtures/vision/ratecard-demo.jpg, if present)
 *
 * Results (latencies, json_schema support) print to stdout as Markdown —
 * the human pastes them into docs/ilmu-smoke.md.
 *
 * No secrets are printed; the key is read from the environment only.
 */

import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require_ = createRequire(import.meta.url);
const OpenAI = require_('openai').default ?? require_('openai');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const BASE_URL = process.env.ILMU_BASE_URL ?? 'https://api.ilmu.ai/v1';
const API_KEY = process.env.ILMU_API_KEY;
const LLM_MODEL = process.env.ILMU_LLM_MODEL ?? 'ilmu-mini-v3.3';
const ASR_MODEL = process.env.ILMU_ASR_MODEL ?? 'ilmu-asr-v4.2';
const VISION_MODEL = process.env.ILMU_VISION_MODEL ?? 'ilmu-vision-v1.3';

if (!API_KEY) {
  console.error('ILMU_API_KEY is not set. This script is human-run (B26); see handoff NEEDS USER.');
  process.exit(1);
}

const client = new OpenAI({ baseURL: BASE_URL, apiKey: API_KEY, maxRetries: 0 });

const ms = (t0: bigint): string => `${Number(process.hrtime.bigint() - t0) / 1e6} ms`;

const results: string[] = [];

async function smokeModels(): Promise<void> {
  const t0 = process.hrtime.bigint();
  const res = await client.models.list();
  const ids = [...res.data].map((m: { id: string }) => m.id);
  results.push(`| /v1/models | ok | ${ms(t0)} | ${ids.length} models: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', …' : ''} |`);
}

async function smokeChatJsonSchema(): Promise<void> {
  const t0 = process.hrtime.bigint();
  const schema = {
    type: 'object',
    properties: { venue: { type: 'string' }, pax: { type: 'number' } },
    required: ['venue', 'pax'],
    additionalProperties: false,
  };
  let jsonSchemaAccepted: boolean;
  let content: string;
  try {
    const res = await client.chat.completions.create({
      model: LLM_MODEL,
      messages: [
        { role: 'system', content: 'Extract fields. Output JSON only.' },
        { role: 'user', content: 'Dinner at MITEC, more or less 1500 people. Return {"venue": string, "pax": number}.' },
      ],
      temperature: 0,
      response_format: { type: 'json_schema', json_schema: { name: 'smoke', schema, strict: true } },
    });
    jsonSchemaAccepted = true;
    content = res.choices[0]?.message?.content ?? '';
  } catch (err) {
    // 400 → ILMU rejects json_schema for this model; retry with json_object
    const res = await client.chat.completions.create({
      model: LLM_MODEL,
      messages: [
        { role: 'system', content: 'Extract fields. Output JSON only.' },
        { role: 'user', content: 'Dinner at MITEC, more or less 1500 people. Return {"venue": string, "pax": number}.' },
      ],
      temperature: 0,
      response_format: { type: 'json_object' },
    });
    jsonSchemaAccepted = false;
    content = res.choices[0]?.message?.content ?? '';
    void err;
  }
  results.push(`| chat json_schema (${LLM_MODEL}) | ${jsonSchemaAccepted ? 'accepted' : 'FALLBACK json_object'} | ${ms(t0)} | ${content.slice(0, 80)} |`);
}

async function smokeAsr(): Promise<void> {
  const file = path.join(repoRoot, 'tests/fixtures/audio/hello.ogg');
  if (!existsSync(file)) {
    results.push(`| ASR ${ASR_MODEL} | SKIPPED | — | tests/fixtures/audio/hello.ogg missing (record a ≤10 s team-voiced note, B59/B26) |`);
    return;
  }
  const t0 = process.hrtime.bigint();
  const res = await client.audio.transcriptions.create({
    file: new File([readFileSync(file)], 'hello.ogg', { type: 'audio/ogg' }),
    model: ASR_MODEL,
    response_format: 'json',
  });
  results.push(`| ASR ${ASR_MODEL} | ok | ${ms(t0)} | "${res.text.slice(0, 60)}" |`);
}

async function smokeVision(): Promise<void> {
  const file = path.join(repoRoot, 'tests/fixtures/vision/ratecard-demo.jpg');
  if (!existsSync(file)) {
    results.push(`| vision ${VISION_MODEL} | SKIPPED | — | tests/fixtures/vision/ratecard-demo.jpg missing (photo of a printed demo price list) |`);
    return;
  }
  const t0 = process.hrtime.bigint();
  const dataUrl = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  const res = await client.chat.completions.create({
    model: VISION_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Extract the first three item names and prices from this price list as JSON. Do not invent prices.' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  });
  const content = res.choices[0]?.message?.content ?? '';
  results.push(`| vision ${VISION_MODEL} | ok | ${ms(t0)} | ${content.slice(0, 80)} |`);
}

async function main(): Promise<void> {
  console.info(`ILMU smoke — base ${BASE_URL}, llm ${LLM_MODEL}, asr ${ASR_MODEL}, vision ${VISION_MODEL}\n`);
  const checks: [string, () => Promise<void>][] = [
    ['models', smokeModels],
    ['chat json_schema', smokeChatJsonSchema],
    ['asr', smokeAsr],
    ['vision', smokeVision],
  ];
  for (const [name, fn] of checks) {
    try {
      await fn();
    } catch (err) {
      results.push(`| ${name} | FAILED | — | ${(err as Error).message.slice(0, 120)} |`);
    }
  }
  console.info('# ILMU live smoke (B26) — paste into docs/ilmu-smoke.md\n');
  console.info(`Date: ${new Date().toISOString()}`);
  console.info('Base URL: ' + BASE_URL);
  console.info('\n| Check | Result | Latency | Detail |');
  console.info('|---|---|---|---|');
  for (const line of results) console.info(line);
}

main().catch((err: unknown) => {
  console.error('smoke FAILED:', err);
  process.exit(1);
});
