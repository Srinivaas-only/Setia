/**
 * B27 tests — completeJSON (lib/ai/json.ts) + catalogue norm/prematch/render
 * (lib/ai/catalogue.ts), TECH §6.2–§6.3. All provider calls are fakes.
 */

import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';

import { completeJSON } from '../json';
import { norm, prematch, renderCatalogue } from '../catalogue';
import { demoAVCatalogue } from '../../engine/__tests__/fixtures/demo-av';

// ---------------------------------------------------------------------------
// completeJSON

const Schema = z.object({ venue: z.string(), pax: z.number() });

const fakeProvider = (texts: string[]) => ({
  name: 'fake',
  capabilities: { asr: false, vision: false, jsonMode: true, acceptsAudio: [] },
  complete: vi.fn(async () => ({ text: texts.shift() ?? '{}' })),
  transcribe: vi.fn(async () => ({ text: '', language: null, segments: [], provider: 'fake', duration_s: null })),
});

describe('completeJSON (TECH §6.2)', () => {
  it('parses plain JSON', async () => {
    const p = fakeProvider(['{"venue":"MITEC, KL","pax":1500}']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res).toEqual({ ok: true, data: { venue: 'MITEC, KL', pax: 1500 }, attempts: 1 });
  });

  it('strips markdown code fences', async () => {
    const p = fakeProvider(['```json\n{"venue":"MITEC","pax":300}\n```']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res.ok).toBe(true);
  });

  it('takes substring from first { to last }', async () => {
    const p = fakeProvider(['Sure! Here is the JSON you asked for: {"venue":"KL","pax":100} hope that helps']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res.ok).toBe(true);
  });

  it('one repair attempt on schema failure', async () => {
    const p = fakeProvider(['{"venue":"MITEC"}', '{"venue":"MITEC","pax":1}']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res).toEqual({ ok: true, data: { venue: 'MITEC', pax: 1 }, attempts: 2 });
    // repair appends assistant (bad) + user (repair instruction) messages
    const call2 = p.complete.mock.calls[1] as unknown as [Array<{ role: string; content: string }>];
    const convo: Array<{ role: string; content: string }> = call2[0];
    expect(convo.length).toBe(3); // initial user + assistant bad + repair instruction
    expect(convo[2]!.content).toContain('failed validation');
  });

  it('still failing after repair → SCHEMA error', async () => {
    const p = fakeProvider(['{"venue":"MITEC"}', '{"venue":"still no pax"}']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe('SCHEMA');
  });

  it('invalid JSON → INVALID_JSON error (after repair attempt)', async () => {
    const p = fakeProvider(['not json at all', 'still not {json']);
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe('INVALID_JSON');
  });

  it('provider throw → PROVIDER error', async () => {
    const p = fakeProvider([]);
    p.complete.mockRejectedValueOnce(new Error('boom'));
    const res = await completeJSON(Schema, [{ role: 'user', content: 'x' }], { purpose: 'extract' }, p);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe('PROVIDER');
  });

  it('semantic validator runs after schema validation and can correct', async () => {
    const p = fakeProvider(['{"venue":"MITEC","pax":1500}']);
    const res = await completeJSON(
      Schema,
      [{ role: 'user', content: 'x' }],
      { purpose: 'extract' },
      p,
      (data) => ({ ...data, venue: data.venue.toUpperCase() }),
    );
    expect(res).toEqual({ ok: true, data: { venue: 'MITEC', pax: 1500 }, attempts: 1 });
  });
});

// ---------------------------------------------------------------------------
// norm (TECH §6.3)

describe('norm (catalogue normaliser)', () => {
  it('lowercases and strips punctuation to spaces', () => {
    expect(norm('PA System, bro!')).toBe('pa system bro');
  });
  it('strips diacritics (NFKD)', () => {
    expect(norm('sistem bunyí')).toBe('sistem bunyi');
  });
  it('maps BM number words', () => {
    expect(norm('dua mic')).toBe('2 mic');
    expect(norm('sepuluh moving head')).toBe('10 moving head');
  });
  it('maps EN number words', () => {
    expect(norm('two mic')).toBe('2 mic');
    expect(norm('twelve moving heads')).toBe('12 moving heads');
  });
  it('maps k suffix (1.5k → 1500)', () => {
    expect(norm('1.5k pax')).toBe('1500 pax');
  });
  it('collapses spaces', () => {
    expect(norm('  big    concert   sound  ')).toBe('big concert sound');
  });
  it('applies workspace synonyms (a = b hints)', () => {
    const hints = ['lampu = light', 'mik = mic', 'tetamu = pax'];
    expect(norm('lampu mik tetamu', hints)).toBe('light mic pax');
  });
});

// ---------------------------------------------------------------------------
// prematch (TECH §6.3)

describe('prematch', () => {
  it('"big concert sound for 1.5k pax" prematches SND-LA-PKG score 1.0', () => {
    const res = prematch('big concert sound for 1.5k pax', demoAVCatalogue);
    const hit = res.find((r) => r.code === 'SND-LA-PKG');
    expect(hit).toBeDefined();
    expect(hit!.score).toBe(1.0);
    expect(hit!.phrase).toBe('big concert sound');
    expect(hit!.alias).toBe('big concert sound');
  });

  it('exact alias window gets score 1.0 (moving head)', () => {
    const res = prematch('we need 12 moving head and 4 follow spot', demoAVCatalogue);
    const mh = res.find((r) => r.code === 'LX-MH');
    expect(mh!.score).toBe(1.0);
    const fs = res.find((r) => r.code === 'LX-FS');
    expect(fs!.score).toBe(1.0);
  });

  it('fuzzy BM alias "lampu bergerak" matches LX-MH (with synonym hints)', () => {
    const hints = ['lampu = light'];
    const res = prematch('lampu bergerak banyak', demoAVCatalogue, hints);
    const mh = res.find((r) => r.code === 'LX-MH');
    expect(mh).toBeDefined();
    expect(mh!.score).toBeGreaterThanOrEqual(0.5);
  });

  it('non-overlapping greedy by score', () => {
    const res = prematch('line array plus big concert sound', demoAVCatalogue);
    const phrases = res.map((r) => r.phrase);
    // no phrase may be a substring of another (overlap guard)
    for (const a of phrases) for (const b of phrases) {
      if (a !== b) expect(a.includes(b)).toBe(false);
    }
  });

  it('max 20 results', () => {
    const many = Array.from({ length: 100 }, (_, i) => `moving head ${i}`).join(' ');
    const res = prematch(many, demoAVCatalogue);
    expect(res.length).toBeLessThanOrEqual(20);
  });

  it('returns spans into the normalised transcript', () => {
    const res = prematch('big concert sound for 1.5k pax', demoAVCatalogue);
    const hit = res.find((r) => r.code === 'SND-LA-PKG')!;
    expect(hit.span[0]).toBeLessThan(hit.span[1]);
    const sliced = norm('big concert sound for 1.5k pax').slice(hit.span[0], hit.span[1]);
    expect(sliced).toBe('big concert sound');
  });
});

// ---------------------------------------------------------------------------
// renderCatalogue (TECH §6.3)

describe('renderCatalogue', () => {
  it('renders CODE | name | unit | aliases per line', () => {
    const block = renderCatalogue(demoAVCatalogue);
    const line = block.split('\n').find((l) => l.startsWith('SND-LA-PKG |'))!;
    expect(line).toContain('Line array sound package');
    expect(line).toContain('per_day package');
    expect(line).toContain('big concert sound');
  });

  it('tiered items mention "tiered by pax/quantity"', () => {
    const block = renderCatalogue(demoAVCatalogue);
    expect(block).toContain('tiered by pax');
    expect(block).toContain('tiered by quantity');
  });

  it('LED P48 line includes presets', () => {
    const block = renderCatalogue(demoAVCatalogue);
    const line = block.split('\n').find((l) => l.startsWith('LED-P48 |'))!;
    expect(line).toContain('Standard 6m x 3.5m');
    expect(line).toContain('Widescreen 10m x 3.5m');
  });

  it('one line per active item (29 for demo-av)', () => {
    const block = renderCatalogue(demoAVCatalogue);
    expect(block.split('\n').filter((l) => l.trim()).length).toBe(29);
  });
});
