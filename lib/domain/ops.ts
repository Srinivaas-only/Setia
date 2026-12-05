import { z } from 'zod';
import { LineRequest, IsoDate, Size, JobDiscount } from './jobspec';

/**
 * ChangeOp union — TECH_SPEC §4.2 (verbatim schema).
 * Question options and manual console edits are also expressed as ChangeOp[]
 * — one mutation path for everything.
 */

const Target = z.union([z.object({ line_id: z.string() }), z.object({ item_ref: z.string() })]);
const Evidence = {
  evidence: z.string().max(160),
  confidence: z.number().min(0).max(1),
};

export const ChangeOp = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_line'),
    line: LineRequest.omit({ id: true, origin: true }),
    ...Evidence,
  }),
  z.object({ op: z.literal('remove_line'), target: Target, ...Evidence }),
  z.object({
    op: z.literal('update_line'),
    target: Target,
    set: z.object({
      quantity: z.number().int().positive().optional(),
      size: Size.optional(),
      days: z.number().int().positive().optional(),
      hours: z.number().positive().optional(),
      pax: z.number().int().positive().optional(),
      item_ref: z.string().optional(),
      preset_id: z.string().optional(),
    }),
    ...Evidence,
  }),
  z.object({ op: z.literal('set_show_dates'), dates: z.array(IsoDate).min(1), ...Evidence }),
  z.object({
    op: z.literal('set_rehearsal'),
    count: z.number().int().min(0).max(14),
    dates: z.array(IsoDate).nullable(), // dates null => engine default placement
    ...Evidence,
  }),
  z.object({ op: z.literal('set_pax'), pax: z.number().int().positive(), ...Evidence }),
  z.object({
    op: z.literal('set_venue'),
    venue: z.object({ label: z.string(), city: z.string().nullable() }),
    ...Evidence,
  }),
  z.object({ op: z.literal('set_hours_per_day'), hours: z.number().positive().max(24), ...Evidence }),
  z.object({ op: z.literal('set_flag'), flag: z.string(), value: z.boolean(), ...Evidence }),
  z.object({ op: z.literal('note'), text: z.string().max(200), ...Evidence }),
  z.object({ op: z.literal('set_discount'), discount: JobDiscount.nullable(), ...Evidence }),
]);
export type ChangeOp = z.infer<typeof ChangeOp>;
