import { z } from 'zod';

/**
 * Rule params — TECH_SPEC §5.1 RuleSet (the `params` jsonb of each `rules` row),
 * Zod-validated per rule kind. Mirrors the engine's RuleSet shapes so the DB
 * layer (lib/db/load-workspace.ts) can validate rows before handing them to
 * the engine.
 */

export const TaxParams = z.object({
  sst_registered: z.boolean(),
  label: z.string(),
  /** e.g. { equipment: 600, crew: 800, transport: 800 }; 0 = exempt */
  rate_bps_by_category: z.record(z.string(), z.number().int().min(0).max(10000)),
  /** categories not listed (incl. 'surcharge' fallbacks) */
  default_rate_bps: z.number().int().min(0).max(10000),
  confirm_note: z.string(),
});
export type TaxParams = z.infer<typeof TaxParams>;

export const DepositParams = z.object({
  rate_bps: z.number().int().min(0).max(10000),
  /** 'subtotal' = pre-SST */
  basis: z.enum(['subtotal', 'total']),
  round_to_sen: z.number().int().positive(),
});
export type DepositParams = z.infer<typeof DepositParams>;

export const MultiDayParams = z.object({
  categories: z.array(z.string()),
  tiers: z.array(z.object({ min_days: z.number().int().positive(), bps: z.number().int().min(0).max(10000) })),
});
export type MultiDayParams = z.infer<typeof MultiDayParams>;

export const RehearsalParams = z.object({
  /** bps of day rate per category; absent = not charged */
  by_category: z.record(z.string(), z.number().int().min(0).max(10000)),
  placement: z.enum(['before_show', 'none']),
});
export type RehearsalParams = z.infer<typeof RehearsalParams>;

export const MinimumParams = z.object({
  subtotal_sen: z.number().int().positive(),
  label: z.string(),
  /** the MIN line is taxed as this category */
  category: z.string(),
});
export type MinimumParams = z.infer<typeof MinimumParams>;

export const SurchargeWhen = z.discriminatedUnion('type', [
  z.object({ type: z.literal('always') }),
  z.object({ type: z.literal('weekday'), days: z.array(z.number().int().min(0).max(6)) }), // 0=Sun..6=Sat
  z.object({ type: z.literal('date_range'), from: z.string(), to: z.string() }),
  z.object({ type: z.literal('flag'), flag: z.string() }),
]);
export type SurchargeWhen = z.infer<typeof SurchargeWhen>;

export const SurchargeParams = z.object({
  id: z.string(),
  label: z.string(),
  categories: z.array(z.string()),
  bps: z.number().int().min(0).max(10000).optional(),
  flat_sen: z.number().int().min(0).optional(),
  when: SurchargeWhen,
});
export type SurchargeParams = z.infer<typeof SurchargeParams>;

export const MarginParams = z.object({
  floor_bps: z.number().int().min(0).max(10000),
});
export type MarginParams = z.infer<typeof MarginParams>;

export const OvertimeParams = z.object({
  crew_day_hours: z.number().positive(),
  ot_item_code: z.string(),
  ot_cost_per_hour_sen: z.number().int().min(0),
});
export type OvertimeParams = z.infer<typeof OvertimeParams>;

export const RuleParams = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tax'), ...TaxParams }),
  z.object({ kind: z.literal('deposit'), ...DepositParams }),
  z.object({ kind: z.literal('multi_day_discount'), ...MultiDayParams }),
  z.object({ kind: z.literal('rehearsal_day'), ...RehearsalParams }),
  z.object({ kind: z.literal('minimum_charge'), ...MinimumParams }),
  z.object({ kind: z.literal('surcharge'), ...SurchargeParams }),
  z.object({ kind: z.literal('margin_guardrail'), ...MarginParams }),
  z.object({ kind: z.literal('overtime'), ...OvertimeParams }),
]);
export type RuleParams = z.infer<typeof RuleParams>;

export const RuleKind = z.enum([
  'tax',
  'deposit',
  'multi_day_discount',
  'rehearsal_day',
  'minimum_charge',
  'surcharge',
  'margin_guardrail',
  'overtime',
]);
export type RuleKind = z.infer<typeof RuleKind>;
