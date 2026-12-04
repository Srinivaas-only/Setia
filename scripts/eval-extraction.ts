/**
 * scripts/eval-extraction.ts — B33 (TECH §6.10). Field-level extraction
 * accuracy harness.
 *
 * Runs fixtures/eval/*.json through the configured provider (default: the
 * env-selected provider; `--provider mock` for CI), normalises dates/
 * numbers/SKUs, prints a Markdown table of per-field accuracy split by
 * language mix and real vs synthetic, and writes docs/eval-results.md.
 *
 * Fixtures: {transcript, message_date, workspace, expected: Partial<JobSpec>,
 * origin: 'synthetic' | 'real', language_mix}. Synthetic fixtures are
 * seeded from s1–s7 (never presented as real TSL data).
 *
 * Money rule: no money handled here — extraction only.
 */

import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { extractJobSpec, type ExtractEnv } from '../lib/ai/extract';
import { getLLM, type AIProvider } from '../lib/ai/provider';
import { mockProvider } from '../lib/ai/mock';
import { demoAVCatalogue, demoAVRules } from '../lib/engine/__tests__/fixtures/demo-av';
import { demoDapurCatalogue, demoDapurRules } from '../lib/engine/__tests__/fixtures/demo-dapur';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

type EvalFixture = {
  origin?: 'synthetic' | 'real';
  workspace: 'demo-av' | 'demo-dapur';
  message_date: string;
  transcript: string;
  expected: {
    show_dates?: string[];
    pax?: number;
    venue?: { label: string };
    intent?: string;
    lines?: { item_ref?: string | null; quantity?: number | null }[];
  };
  language_mix?: 'ms' | 'en' | 'mixed';
};

const args = process.argv.slice(2);
const providerIdx = args.indexOf('--provider');
const providerName = providerIdx !== -1 ? args[providerIdx + 1] : undefined;

function providerFor(): AIProvider {
  if (providerName === 'mock') return mockProvider;
  return getLLM();
}

const AV_HINTS = [
  'PA = sound system', 'lapel = clip-on mic = mic kolar', 'moving light = moving head = sharpy',
  'LED backdrop = LED wall behind stage', 'lampu = light', 'mik = mic', 'lori = lorry',
  'skrin = screen', 'orang = pax', 'tetamu = pax', 'rehearsal = raptai',
];
const DAPUR_HINTS = [
  'kenduri = feast/wedding reception', 'khemah = canopy tent', 'tetamu = orang = pax',
  'air = drinks', 'kawah = large wok', 'lauk = dish', 'pinggan kaca = glass crockery',
];

function envFor(fx: EvalFixture): ExtractEnv {
  if (fx.workspace === 'demo-dapur') {
    return {
      catalogue: demoDapurCatalogue,
      workspace_name: 'Demo Dapur',
      vertical_label: 'catering (kenduri, corporate buffet)',
      extraction_hints: DAPUR_HINTS,
      channel: 'eval',
      message_date: fx.message_date,
      message_weekday: 'Friday',
      client_label: null,
    };
  }
  return {
    catalogue: demoAVCatalogue,
    workspace_name: 'Demo AV Co',
    vertical_label: 'live event AV production (sound, lighting, LED)',
    extraction_hints: AV_HINTS,
    channel: 'eval',
    message_date: fx.message_date,
    message_weekday: 'Friday',
    client_label: null,
  };
}

type FieldChecks = Record<string, { hit: number; total: number }>;

function checkField(checks: FieldChecks, field: string, hit: boolean): void {
  const c = (checks[field] ??= { hit: 0, total: 0 });
  c.total += 1;
  if (hit) c.hit += 1;
}

async function main(): Promise<void> {
  const dir = path.join(repoRoot, 'fixtures/eval');
  if (!existsSync(dir)) {
    console.error('fixtures/eval/ not found');
    process.exit(1);
  }
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const provider = providerFor();

  const checks: FieldChecks = {};
  const byMix: Record<string, { hit: number; total: number }> = {};
  const byOrigin: Record<string, { hit: number; total: number }> = {};
  const rows: { file: string; origin: string; mix: string; ok: boolean; failed: string[] }[] = [];

  for (const file of files) {
    const fx = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as EvalFixture;
    const mix = fx.language_mix ?? 'unknown';
    const origin = fx.origin ?? 'synthetic';
    const failed: string[] = [];

    const res = await extractJobSpec(fx.transcript, envFor(fx), provider);
    if (!res.ok) {
      // provider-level failure: every expected field counts as a miss
      for (const field of Object.keys(fx.expected)) {
        checkField(checks, field, false);
        const m = (byMix[mix] ??= { hit: 0, total: 0 });
        m.total += 1;
        const o = (byOrigin[origin] ??= { hit: 0, total: 0 });
        o.total += 1;
      }
      rows.push({ file, origin, mix, ok: false, failed: ['EXTRACTION_FAILED'] });
      continue;
    }

    const spec = res.spec;
    if (fx.expected.show_dates) {
      const hit = JSON.stringify(spec.show_dates) === JSON.stringify(fx.expected.show_dates);
      checkField(checks, 'show_dates', hit);
      const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
      const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
      if (!hit) failed.push('show_dates');
    }
    if (fx.expected.pax !== undefined) {
      const hit = spec.pax === fx.expected.pax;
      checkField(checks, 'pax', hit);
      const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
      const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
      if (!hit) failed.push('pax');
    }
    if (fx.expected.venue) {
      const hit = spec.venue?.label === fx.expected.venue.label;
      checkField(checks, 'venue', hit);
      const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
      const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
      if (!hit) failed.push('venue');
    }
    if (fx.expected.intent) {
      const hit = res.intent === fx.expected.intent;
      checkField(checks, 'intent', hit);
      const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
      const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
      if (!hit) failed.push('intent');
    }
    if (fx.expected.lines) {
      const exp = fx.expected.lines;
      const got = spec.lines;
      let itemHits = 0;
      let qtyHits = 0;
      for (let i = 0; i < exp.length; i++) {
        const e = exp[i]!;
        const g = got[i];
        if (g && e.item_ref !== undefined && g.item_ref === e.item_ref) itemHits += 1;
        if (g && e.quantity !== undefined && g.quantity === e.quantity) qtyHits += 1;
      }
      // per-item_ref fields (one check per expected line)
      for (let i = 0; i < exp.length; i++) {
        const e = exp[i]!;
        const g = got[i];
        const hit = Boolean(g && e.item_ref !== undefined && g.item_ref === e.item_ref);
        checkField(checks, 'item_ref', hit);
        const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
        const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
        if (!hit) failed.push(`item_ref[${i}]`);
      }
      for (let i = 0; i < exp.length; i++) {
        const e = exp[i]!;
        if (e.quantity === undefined) continue;
        const g = got[i];
        const hit = Boolean(g && g.quantity === e.quantity);
        checkField(checks, 'quantity', hit);
        const m = (byMix[mix] ??= { hit: 0, total: 0 }); m.total += 1; if (hit) m.hit += 1;
        const o = (byOrigin[origin] ??= { hit: 0, total: 0 }); o.total += 1; if (hit) o.hit += 1;
        if (!hit) failed.push(`quantity[${i}]`);
      }
      void itemHits; void qtyHits;
    }
    rows.push({ file, origin, mix, ok: failed.length === 0, failed });
  }

  // Markdown output
  const pct = (c: { hit: number; total: number }): string =>
    c.total === 0 ? '—' : `${Math.round((c.hit / c.total) * 100)}% (${c.hit}/${c.total})`;

  const lines: string[] = [];
  lines.push('# Extraction accuracy (B33)');
  lines.push('');
  lines.push(`Provider: \`${providerName ?? 'env default'}\` · Fixtures: ${files.length} · Date: ${new Date().toISOString().slice(0, 10)}`);
  lines.push('');
  lines.push('## Per-field accuracy');
  lines.push('');
  lines.push('| Field | Accuracy |');
  lines.push('|---|---|');
  for (const [field, c] of Object.entries(checks)) lines.push(`| ${field} | ${pct(c)} |`);
  lines.push('');
  lines.push('## By language mix');
  lines.push('');
  lines.push('| Mix | Field checks |');
  lines.push('|---|---|');
  for (const [mix, c] of Object.entries(byMix)) lines.push(`| ${mix} | ${pct(c)} |`);
  lines.push('');
  lines.push('## Real vs synthetic');
  lines.push('');
  lines.push('| Origin | Field checks |');
  lines.push('|---|---|');
  for (const [origin, c] of Object.entries(byOrigin)) lines.push(`| ${origin} | ${pct(c)} |`);
  lines.push('');
  lines.push('## Per-fixture');
  lines.push('');
  lines.push('| Fixture | Origin | Mix | Result | Failed |');
  lines.push('|---|---|---|---|---|');
  for (const r of rows) {
    lines.push(`| ${r.file} | ${r.origin} | ${r.mix} | ${r.ok ? '✓' : '✗'} | ${r.failed.join(', ') || '—'} |`);
  }
  lines.push('');

  const md = lines.join('\n');
  console.info(md);
  const docsDir = path.join(repoRoot, 'docs');
  if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true });
  writeFileSync(path.join(docsDir, 'eval-results.md'), md);
  console.info('\n[eval] written to docs/eval-results.md');
}

main().catch((err: unknown) => {
  console.error('[eval] FAILED:', err);
  process.exit(1);
});
