/**
 * B29 tests — extraction prompt (verbatim §6.4) + extract.ts mapping to
 * JobSpec. Acceptance (BUILD_PLAN B29): mock provider + s1 fixture →
 * JobSpec equal to MITEC_V1 minus LED size.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildExtractMessages, EXTRACT_SYSTEM } from '../prompts/extract';
import { extractJobSpec, toJobSpec, ExtractionOutput, type ExtractionOutput as EO } from '../extract';
import { mockProvider } from '../mock';
import { demoAVCatalogue } from '../../engine/__tests__/fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { prematch } from '../catalogue';
import { redact } from '../../privacy/redact';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../fixtures/sandbox/s1-manglish-promoter.json'), 'utf8'),
) as { transcript: string; extraction: EO };

const HINTS = [
  'PA = sound system', 'lapel = clip-on mic = mic kolar', 'moving light = moving head = sharpy',
  'LED backdrop = LED wall behind stage', 'lampu = light', 'mik = mic', 'lori = lorry',
  'skrin = screen', 'orang = pax', 'tetamu = pax', 'rehearsal = raptai',
];

describe('extract prompt (verbatim §6.4)', () => {
  it('system prompt contains the spec rule lines verbatim', () => {
    expect(EXTRACT_SYSTEM).toContain('You are the extraction module of Setia, a backstage assistant for');
    expect(EXTRACT_SYSTEM).toContain('RULES');
    expect(EXTRACT_SYSTEM).toContain(
      '1. Items: map each product or service the client asks for to exactly ONE code from CATALOGUE',
    );
    expect(EXTRACT_SYSTEM).toContain('8. Privacy: NEVER output personal names');
    expect(EXTRACT_SYSTEM).toContain('14. Output ONE JSON object only. No markdown, no comments.');
    expect(EXTRACT_SYSTEM).toContain('ALIAS PRE-MATCHES (found by simple text matching; they may be wrong)');
  });

  it('builds messages with catalogue, hints and redacted transcript', () => {
    const msgs = buildExtractMessages({
      workspace_name: 'Demo AV Co',
      vertical_label: 'live event AV production (sound, lighting, LED)',
      extraction_hints: HINTS,
      catalogue: demoAVCatalogue,
      prematches: prematch(fixture.transcript, demoAVCatalogue, HINTS),
      channel: 'sandbox',
      transcript: fixture.transcript,
      message_date: '2026-12-04',
      message_weekday: 'Friday',
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe('system');
    expect(msgs[0]!.content).toContain('SND-LA-PKG | Line array sound package');
    expect(msgs[0]!.content).toContain('big concert sound');
    expect(msgs[1]!.content).toContain('CHANNEL: sandbox');
    expect(msgs[1]!.content).toContain('"""');
  });

  it('transcript is redacted in the user message (PII never reaches the prompt un-redacted)', () => {
    const withPii = 'Eh bro, Encik Ahmad at 0123456789 wants big concert sound';
    const msgs = buildExtractMessages({
      workspace_name: 'Demo AV Co',
      vertical_label: 'av',
      extraction_hints: [],
      catalogue: demoAVCatalogue,
      prematches: [],
      channel: 'sandbox',
      transcript: withPii,
      message_date: '2026-12-04',
      message_weekday: 'Friday',
    });
    expect(msgs[1]!.content).not.toContain('0123456789');
    expect(msgs[1]!.content).toContain('[PHONE]');
    expect(msgs[1]!.content).toContain('[name]');
  });
});

describe('s1 fixture — ExtractionOutput → JobSpec', () => {
  it('fixture extraction validates against the Zod schema', () => {
    const parsed = ExtractionOutput.safeParse(fixture.extraction);
    expect(parsed.success).toBe(true);
  });

  it('mock provider + s1 fixture → JobSpec equal to MITEC_V1 minus LED size', async () => {
    const res = await extractJobSpec(fixture.transcript, {
      catalogue: demoAVCatalogue,
      workspace_name: 'Demo AV Co',
      vertical_label: 'live event AV production (sound, lighting, LED)',
      extraction_hints: HINTS,
      channel: 'sandbox',
      message_date: '2026-12-04',
      message_weekday: 'Friday',
      client_label: 'Client A',
    }, mockProvider);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const spec = res.spec;
    // MITEC_V1 comparisons (title, dates, pax, venue, language, line count)
    expect(spec.title).toBe(MITEC_V1.title);
    expect(spec.show_dates).toEqual(MITEC_V1.show_dates);
    expect(spec.pax).toBe(MITEC_V1.pax);
    expect(spec.venue).toEqual(MITEC_V1.venue);
    expect(spec.language).toBe(MITEC_V1.language);
    expect(spec.client_label).toBe('Client A');
    expect(spec.lines).toHaveLength(6);
    expect(spec.next_line_seq).toBe(7);
    // minus LED size: l4 LED-P48 has size null (MITEC_V1 has 6×3.5)
    const led = spec.lines.find((l) => l.item_ref === 'LED-P48')!;
    expect(led.size).toBeNull();
    // lines map 1:1 to MITEC_V1's (ids, item_refs, quantities)
    for (let i = 0; i < 6; i++) {
      expect(spec.lines[i]!.id).toBe(MITEC_V1.lines[i]!.id);
      expect(spec.lines[i]!.item_ref).toBe(MITEC_V1.lines[i]!.item_ref);
      expect(spec.lines[i]!.quantity).toBe(MITEC_V1.lines[i]!.quantity);
      expect(spec.lines[i]!.origin).toBe('extracted');
    }
  });
});

describe('toJobSpec mapping rules', () => {
  const env = {
    catalogue: demoAVCatalogue,
    workspace_name: 'Demo AV Co',
    vertical_label: 'av',
    extraction_hints: [] as string[],
    channel: 'sandbox',
    message_date: '2026-12-04',
    message_weekday: 'Friday',
    client_label: null,
  };

  it('assigns l1…ln and next_line_seq = n+1', () => {
    const spec = toJobSpec(fixture.extraction, env, fixture.transcript);
    expect(spec.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
    expect(spec.next_line_seq).toBe(7);
  });

  it('unknown item_ref corrected to null by the semantic fix (UNKNOWN_ITEM path)', () => {
    const bad = {
      ...fixture.extraction,
      lines: [
        { ...fixture.extraction.lines[0]!, item_ref: 'NOT-A-CODE' },
        ...fixture.extraction.lines.slice(1),
      ],
    } as EO;
    const spec = toJobSpec(bad, env, fixture.transcript);
    expect(spec.lines[0]!.item_ref).toBeNull();
  });

  it('line confidence < 0.6 stays as-is (deterministic ambiguity detector asks)', () => {
    const lowConf = {
      ...fixture.extraction,
      lines: [{ ...fixture.extraction.lines[0]!, confidence: 0.4 }],
    } as EO;
    const spec = toJobSpec(lowConf, env, fixture.transcript);
    expect(spec.lines[0]!.confidence).toBe(0.4);
  });
});

describe('mock provider fixture lookup', () => {
  it('s1 transcript is found by the mock (hash path works end-to-end)', async () => {
    const out = await mockProvider.complete(
      [
        { role: 'system', content: 'sys' },
        { role: 'user', content: fixture.transcript },
      ],
      { purpose: 'extract' },
    );
    const parsed = JSON.parse(out.text) as EO;
    expect(parsed.title).toBe('MITEC dinner, 1,500 pax');
  });
  it('unknown input → deterministic minimal JSON', async () => {
    const out = await mockProvider.complete([{ role: 'user', content: 'zzz unknown' }], { purpose: 'extract' });
    const parsed = JSON.parse(out.text) as { note: string; hash: string };
    expect(parsed.note).toBe('mock provider: no fixture matched');
  });
});

// silence unused import warning for redact (used indirectly above)
void redact;
