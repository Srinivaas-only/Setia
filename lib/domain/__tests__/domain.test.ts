import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { JobSpec, LineRequest, IsoDate, Size } from '../jobspec';
import { ChangeOp } from '../ops';
import { VerticalConfig } from '../vertical-config';
import { TaxParams, RuleParams } from '../rules-params';
import { EventSource, EventTypeName } from '../events';

// ---------- MITEC_V1 helper (used across engine tests later too) ----------
const line = (overrides: Partial<z.infer<typeof LineRequest>> & { id: string }) => ({
  item_ref: null,
  free_text: '',
  quantity: null,
  size: null,
  preset_id: null,
  days: null,
  hours: null,
  pax: null,
  notes: null,
  confidence: 0.9,
  origin: 'extracted' as const,
  ...overrides,
});

export const MITEC_V1 = JobSpec.parse({
  schema_version: 1,
  title: 'MITEC dinner, 1,500 pax',
  event_type: 'corporate dinner',
  venue: { label: 'MITEC, KL', city: 'KL' },
  show_dates: ['2026-12-14'],
  rehearsal_dates: [],
  pax: 1500,
  hours_per_day: null,
  flags: {},
  client_label: 'Client A',
  language: 'mixed',
  field_confidence: { show_dates: 0.95, venue: 0.9, pax: 0.8 },
  assumptions: [],
  next_line_seq: 7,
  lines: [
    line({ id: 'l1', item_ref: 'SND-LA-PKG', free_text: 'big concert sound', quantity: null }),
    line({ id: 'l2', item_ref: 'MIC-WL-HH', free_text: '6 wireless handhelds', quantity: 6 }),
    line({ id: 'l3', item_ref: 'MIC-WL-LAP', free_text: '2 lapel', quantity: 2 }),
    line({ id: 'l4', item_ref: 'LED-P48', free_text: 'one big LED screen', size: { width_m: 6, height_m: 3.5 } }),
    line({ id: 'l5', item_ref: 'LX-MH', free_text: 'moving heads around 12', quantity: 12, confidence: 0.8 }),
    line({ id: 'l6', item_ref: 'LX-FS', free_text: '4 follow spot', quantity: 4 }),
  ],
});

// ---------- jobspec ----------
describe('JobSpec', () => {
  it('accepts MITEC_V1', () => {
    expect(MITEC_V1.title).toBe('MITEC dinner, 1,500 pax');
    expect(MITEC_V1.lines).toHaveLength(6);
    expect(MITEC_V1.next_line_seq).toBe(7);
  });

  it('rejects a line id not matching l{n}', () => {
    expect(() => LineRequest.parse(line({ id: 'x1' }))).toThrow();
  });

  it('validates ISO date FORMAT (spec regex: calendar validity is not checked here)', () => {
    // Spec §4.1 is a format regex only — '2026-13-45' matches the pattern.
    expect(IsoDate.parse('2026-12-14')).toBe('2026-12-14');
    expect(() => IsoDate.parse('14 Dec 2026')).toThrow();
    expect(() => IsoDate.parse('2026/12/14')).toThrow();
    expect(() => IsoDate.parse('2026-12-14T00:00:00Z')).toThrow();
  });

  it('rejects size with zero dimensions', () => {
    expect(() => Size.parse({ width_m: 0, height_m: 3.5 })).toThrow();
    expect(() => Size.parse({ width_m: 6, height_m: 100 })).toThrow();
  });

  it('rejects confidence out of range', () => {
    expect(() => LineRequest.parse(line({ id: 'l1', confidence: 1.5 }))).toThrow();
    expect(() => LineRequest.parse(line({ id: 'l1', confidence: -0.1 }))).toThrow();
  });

  it('rejects unknown origin', () => {
    expect(() => LineRequest.parse(line({ id: 'l1', origin: 'magic' as unknown as 'extracted' }))).toThrow();
  });

  it('rejects wrong schema_version', () => {
    expect(() => JobSpec.parse({ ...MITEC_V1, schema_version: 2 })).toThrow();
  });

  it('defaults flags and assumptions', () => {
    const parsed = JobSpec.parse({ ...MITEC_V1, flags: undefined, assumptions: undefined });
    expect(parsed.flags).toEqual({});
    expect(parsed.assumptions).toEqual([]);
  });
});

// ---------- ops ----------
describe('ChangeOp', () => {
  it('accepts the s4 change set (T5 ops)', () => {
    const ops = ChangeOp.array().parse([
      { op: 'remove_line', target: { line_id: 'l6' }, evidence: 'Cancel the 4 follow spots', confidence: 0.95 },
      { op: 'set_rehearsal', count: 2, dates: null, evidence: 'tambah 2 hari rehearsal before show', confidence: 0.9 },
      {
        op: 'add_line',
        line: {
          item_ref: 'TRN-3T',
          free_text: '3-ton lorry on standby',
          quantity: 1,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.95,
        },
        evidence: 'we need one 3-ton lorry on standby',
        confidence: 0.95,
      },
    ]);
    expect(ops).toHaveLength(3);
  });

  it('rejects an unknown op', () => {
    expect(() =>
      ChangeOp.parse({ op: 'explode', target: { line_id: 'l1' }, evidence: '', confidence: 1 }),
    ).toThrow();
  });

  it('rejects rehearsal count 15', () => {
    expect(() =>
      ChangeOp.parse({ op: 'set_rehearsal', count: 15, dates: null, evidence: '', confidence: 1 }),
    ).toThrow();
  });

  it('rejects missing evidence', () => {
    expect(() => ChangeOp.parse({ op: 'set_pax', pax: 350, confidence: 1 })).toThrow();
  });
});

// ---------- vertical config ----------
describe('VerticalConfig', () => {
  const base = {
    vertical_label: 'live event AV production',
    labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
    categories: [
      { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
      { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
      { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
    ],
    required_fields: ['show_dates'],
    extraction_hints: ['PA = sound system'],
    // thresholds and pdf are provided in full; their field defaults apply when
    // individual fields are omitted:
    thresholds: {
      min_line_confidence: undefined,
      min_field_confidence: 0.75,
      alias_prematch_min: undefined,
      max_questions_per_run: undefined,
    },
    pdf: { show_explanations: undefined, language: undefined, terms: [] },
    baseline: null,
  };

  it('applies documented defaults', () => {
    const cfg = VerticalConfig.parse(base);
    expect(cfg.thresholds.min_line_confidence).toBe(0.6);
    expect(cfg.thresholds.min_field_confidence).toBe(0.75);
    expect(cfg.thresholds.alias_prematch_min).toBe(0.5);
    expect(cfg.thresholds.max_questions_per_run).toBe(3);
    expect(cfg.rehearsal_placement).toBe('before_show');
    expect(cfg.pdf.language).toBe('en');
    expect(cfg.pdf.terms).toEqual([]);
    expect(cfg.baseline).toBeNull();
  });

  it('rejects an unknown required field', () => {
    expect(() => VerticalConfig.parse({ ...base, required_fields: ['duration'] })).toThrow();
  });
});

// ---------- rules params ----------
describe('TaxParams', () => {
  it('accepts the Demo AV Co tax rule', () => {
    const params = TaxParams.parse({
      sst_registered: true,
      label: 'SST',
      rate_bps_by_category: { equipment: 600, crew: 800, transport: 800 },
      default_rate_bps: 800,
      confirm_note: 'Demo rates.',
    });
    expect(params.rate_bps_by_category.equipment).toBe(600);
  });

  it('REJECTS tax params without sst_registered', () => {
    expect(() =>
      TaxParams.parse({
        label: 'SST',
        rate_bps_by_category: {},
        default_rate_bps: 800,
        confirm_note: '',
      }),
    ).toThrow();
  });

  it('rejects rate over 10000 bps', () => {
    expect(() =>
      TaxParams.parse({
        sst_registered: true,
        label: 'SST',
        rate_bps_by_category: { equipment: 600 },
        default_rate_bps: 20000,
        confirm_note: '',
      }),
    ).toThrow();
  });

  it('RuleParams rejects an unknown kind', () => {
    expect(() => RuleParams.parse({ kind: 'magic', floor_bps: 100 })).toThrow();
  });
});

// ---------- events ----------
describe('events', () => {
  it('accepts the 5 source values only', () => {
    expect(EventSource.parse('real_user')).toBe('real_user');
    expect(() => EventSource.parse('fake_user')).toThrow();
  });

  it('accepts known type names only', () => {
    expect(EventTypeName.parse('approval.granted')).toBe('approval.granted');
    expect(() => EventTypeName.parse('approval.revoked')).toThrow();
  });
});
