import { z } from 'zod';

/**
 * VerticalConfig — TECH_SPEC §4.3 (verbatim schema).
 * Stored in workspaces.config. AV vs catering vs tailor differences live in
 * DATA, not code: the engine has no vertical-specific logic.
 */

export const VerticalConfig = z.object({
  vertical_label: z.string(), // "live event AV production" | "catering (kenduri, corporate)"
  labels: z.object({
    job: z.string(),
    job_ms: z.string(), // "Show"/"Majlis"
    show_day: z.string(),
    show_day_ms: z.string(),
    pax: z.string(),
    pax_ms: z.string(), // "pax"/"tetamu"
  }),
  categories: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      label_ms: z.string(),
      order: z.number().int(),
      gear_list: z.boolean().default(false), // appears in gear list / diff
      crew_list: z.boolean().default(false), // appears in crew call / diff
    }),
  ),
  required_fields: z.array(z.enum(['show_dates', 'venue', 'pax'])),
  extraction_hints: z.array(z.string().max(160)).max(30), // glossary lines injected in prompt
  thresholds: z.object({
    min_line_confidence: z.number().default(0.6),
    min_field_confidence: z.number().default(0.7),
    alias_prematch_min: z.number().default(0.5),
    max_questions_per_run: z.number().int().default(3),
  }),
  rehearsal_placement: z.enum(['before_show', 'none']).default('before_show'),
  pdf: z.object({
    show_explanations: z.boolean().default(true),
    language: z.enum(['en', 'ms', 'both']).default('en'),
    terms: z.array(z.string()).default([]),
  }),
  baseline: z
    .object({ median_minutes_to_quote: z.number().nullable(), note: z.string() })
    .nullable(), // for /bukti
});
export type VerticalConfig = z.infer<typeof VerticalConfig>;
