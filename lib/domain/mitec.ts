/**
 * lib/domain/mitec.ts — MITEC_V1 shared golden fixture (TECH §10.3 s1).
 * Extracted from domain.test.ts so production code (the sandbox
 * needs_state fixtures) can import it WITHOUT pulling vitest into the
 * Next.js route bundle (build breaks otherwise — "Vitest failed to
 * access its internal state"). domain.test.ts re-exports it unchanged.
 *
 * Money rule: rates/prices here are DEMO values matching the seed data;
 * the engine computes every total from the catalogue, never from here.
 */

import { z } from 'zod';
import { JobSpec, LineRequest } from './jobspec';

type Line = z.infer<typeof LineRequest>;

const line = (overrides: Partial<Line> & { id: string }): Line => ({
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
  origin: 'extracted',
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

export { line as mitecLine };
