import { describe, it, expect } from 'vitest';
import { findAmbiguities } from '../ambiguities';
import { demoAVCatalogue } from './fixtures/demo-av';
import { demoDapurCatalogue } from './fixtures/demo-dapur';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';
import { VerticalConfig } from '../../domain/vertical-config';
import type { Prematch } from '../../domain/jobspec';

const cat = demoAVCatalogue;

const avConfig = VerticalConfig.parse({
  vertical_label: 'live event AV production',
  labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
  categories: [
    { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
    { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
    { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
  ],
  required_fields: ['show_dates'],
  extraction_hints: ['PA = sound system'],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'before_show',
  pdf: { show_explanations: true, language: 'en', terms: [] },
  baseline: null,
});

const dapurConfig = VerticalConfig.parse({
  vertical_label: 'catering',
  labels: { job: 'Event', job_ms: 'Majlis', show_day: 'Event day', show_day_ms: 'Hari majlis', pax: 'pax', pax_ms: 'tetamu' },
  categories: [
    { key: 'food', label: 'Food', label_ms: 'Makanan', order: 1 },
    { key: 'service', label: 'Service', label_ms: 'Servis', order: 2, crew_list: true },
    { key: 'rental', label: 'Rental', label_ms: 'Sewaan', order: 3, gear_list: true },
    { key: 'delivery', label: 'Delivery', label_ms: 'Penghantaran', order: 4, gear_list: true },
  ],
  required_fields: ['show_dates', 'pax'],
  extraction_hints: ['tetamu = pax'],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'none',
  pdf: { show_explanations: true, language: 'ms', terms: [] },
  baseline: null,
});

// T3 — spec with SND-LA-PKG and pax null → MISSING_PAX with tier options
describe('T3 — MISSING_PAX', () => {
  it('first ambiguity is MISSING_PAX with one option per pax tier', () => {
    const spec = { ...MITEC_V1, pax: null };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    expect(amb[0]!.code).toBe('MISSING_PAX');
    // Fixture tiers: A 1–300, B 301–800, C 801–2,000, D 2,001–null ("2,001+")
    expect(amb[0]!.candidate_options.map((o) => o.label)).toEqual([
      'Up to 300',
      '301–800',
      '801–2,000',
      '2,001+',
    ]);
    // each option carries a set_pax op with the tier's max (or min for unbounded)
    const ops = amb[0]!.candidate_options.map((o) => o.ops[0]);
    expect(ops[0]).toMatchObject({ op: 'set_pax', pax: 300 });
    expect(ops[1]).toMatchObject({ op: 'set_pax', pax: 800 });
    expect(ops[2]).toMatchObject({ op: 'set_pax', pax: 2000 });
    expect(ops[3]).toMatchObject({ op: 'set_pax', pax: 2001 });
  });
});

// T16 — unknown item options
describe('T16 — UNKNOWN_ITEM', () => {
  it('options include top alias candidates + skip', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        ...MITEC_V1.lines,
        {
          id: 'l7',
          item_ref: null,
          free_text: 'smoke machine besar',
          quantity: 2,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.7,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 8,
    };
    // Prematch for the unknown phrase: "smoke machine" is an alias of LX-HAZE
    const prematches: Prematch[] = [
      { phrase: 'smoke machine', code: 'LX-HAZE', alias: 'smoke machine', score: 1.0, span: [0, 13] },
    ];
    const amb = findAmbiguities(spec, cat, avConfig, prematches);
    const first = amb[0]!;
    expect(first.code).toBe('UNKNOWN_ITEM');
    const labels = first.candidate_options.map((o) => o.label);
    expect(labels).toContain('Hazer (LX-HAZE)');
    expect(labels).toContain('Not something we offer — skip');
  });
});

// Priority order (§5.9)
describe('priority order', () => {
  it('MISSING_SHOW_DATES (2) beats MISSING_PAX (3) beats MISSING_SIZE (4)', () => {
    const spec = {
      ...MITEC_V1,
      show_dates: [],
      pax: null,
      lines: [
        { id: 'l1', item_ref: 'LED-P48', free_text: 'big LED', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
        { id: 'l2', item_ref: 'SND-LA-PKG', free_text: 'concert sound', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 3,
    };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    const codes = amb.map((a) => a.code);
    expect(codes.indexOf('MISSING_SHOW_DATES')).toBeLessThan(codes.indexOf('MISSING_PAX'));
    expect(codes.indexOf('MISSING_PAX')).toBeLessThan(codes.indexOf('MISSING_SIZE'));
  });

  it('MISSING_SIZE options from presets (fixture labels)', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        { id: 'l1', item_ref: 'LED-P48', free_text: 'big LED screen', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 2,
    };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    const size = amb.find((a) => a.code === 'MISSING_SIZE')!;
    expect(size.candidate_options.map((o) => o.label)).toEqual([
      'Standard 6m × 3.5m backdrop',
      'Widescreen 10m × 3.5m',
    ]);
  });

  it('MISSING_PAX is blocking for Demo Dapur (required field)', () => {
    const spec = {
      ...MITEC_V1,
      pax: null,
      lines: [
        { id: 'l1', item_ref: 'DP-NM-A', free_text: 'nasi minyak', quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.9, origin: 'extracted' as const },
      ],
      next_line_seq: 2,
    };
    const amb = findAmbiguities(spec, demoDapurCatalogue, dapurConfig, []);
    const pax = amb.find((a) => a.code === 'MISSING_PAX')!;
    expect(pax.blocking).toBe(true);
  });

  it('LOW_FIELD_CONFIDENCE from field_confidence below threshold', () => {
    const spec = {
      ...MITEC_V1,
      field_confidence: { show_dates: 0.4, venue: 0.9, pax: 0.95 },
    };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    expect(amb.some((a) => a.code === 'LOW_FIELD_CONFIDENCE' && a.field_path === 'show_dates')).toBe(true);
  });

  it('MISSING_VENUE non-blocking unless required', () => {
    const spec = { ...MITEC_V1, venue: null };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    const venue = amb.find((a) => a.code === 'MISSING_VENUE');
    if (venue) expect(venue.blocking).toBe(false);
  });

  it('ITEM_AMBIGUOUS for low line confidence', () => {
    const spec = {
      ...MITEC_V1,
      lines: [
        { id: 'l1', item_ref: 'LX-MH', free_text: 'lampu', quantity: 12, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 0.5, origin: 'extracted' as const },
      ],
      next_line_seq: 2,
    };
    const amb = findAmbiguities(spec, cat, avConfig, []);
    expect(amb.some((a) => a.code === 'ITEM_AMBIGUOUS')).toBe(true);
  });
});
