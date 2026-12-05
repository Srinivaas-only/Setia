import { z } from 'zod';

/**
 * JobSpec / LineRequest — TECH_SPEC §4.1 (verbatim schema).
 * Shared by lib/ai and lib/engine: Prematch lives here so the engine's
 * ambiguities.ts can import it without breaking the import boundary.
 */

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const Size = z.object({
  width_m: z.number().positive().max(100),
  height_m: z.number().positive().max(50),
});

export const LineRequest = z.object({
  id: z.string().regex(/^l\d{1,3}$/), // stable within a job: l1, l2, ... never reused
  item_ref: z.string().regex(/^[A-Z0-9-]{2,24}$/).nullable(), // rate item code; null = not resolved
  free_text: z.string().max(120), // client's words, PII-redacted
  quantity: z.number().int().positive().nullable(), // null = not stated (per_pax lines default to job pax)
  size: Size.nullable(), // for unit_label 'sqm': quantity derived from size
  preset_id: z.string().nullable(), // chosen rate_items.presets[].id
  days: z.number().int().positive().nullable(), // null = number of show days
  hours: z.number().positive().nullable(), // per_hour items: hours per unit (total)
  pax: z.number().int().positive().nullable(), // per-line pax override (per_pax items)
  notes: z.string().max(200).nullable(),
  confidence: z.number().min(0).max(1),
  origin: z.enum(['extracted', 'answer', 'owner', 'change']),
});
export type LineRequest = z.infer<typeof LineRequest>;

/** Owner-given discount on the whole job: a fixed amount (sen) or a percentage (bps). */
export const JobDiscount = z.union([
  z.object({ kind: z.literal('amount'), amount_sen: z.number().int().positive() }),
  z.object({ kind: z.literal('percent'), bps: z.number().int().positive().max(10000) }),
]);
export type JobDiscount = z.infer<typeof JobDiscount>;

export const JobSpec = z.object({
  schema_version: z.literal(1),
  title: z.string().max(80), // "MITEC dinner, 1,500 pax"
  event_type: z.string().max(40).nullable(), // "corporate dinner", "kenduri kahwin"
  venue: z
    .object({ label: z.string().max(80), city: z.string().max(40).nullable() })
    .nullable(),
  show_dates: z.array(IsoDate).max(31), // sorted, unique; [] = unknown
  rehearsal_dates: z.array(IsoDate).max(14), // sorted, unique, disjoint from show dates
  pax: z.number().int().positive().max(100000).nullable(),
  hours_per_day: z.number().positive().max(24).nullable(),
  flags: z.record(z.string(), z.boolean()).default({}), // e.g. { outstation: true }
  client_label: z.string().nullable(), // "Client A" — never a real name
  lines: z.array(LineRequest).max(60),
  language: z.enum(['ms', 'en', 'mixed']),
  field_confidence: z.record(z.string(), z.number().min(0).max(1)).default({}), // keys: show_dates, venue, pax
  assumptions: z.array(z.string().max(160)).default([]),
  next_line_seq: z.number().int().positive(), // for allocating l{n}
  discount: JobDiscount.nullable().optional(), // absent/null = no job discount
});
export type JobSpec = z.infer<typeof JobSpec>;

// Lives here (not in lib/ai) so lib/engine/ambiguities.ts can import it without
// breaking the import boundary (TECH §4.1).
export type Prematch = {
  phrase: string;
  code: string;
  alias: string;
  score: number;
  span: [number, number];
};
