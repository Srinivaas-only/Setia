/**
 * types.ts — engine type definitions, TECH_SPEC §5.1 (verbatim shapes).
 * The engine knows nothing about verticals: everything AV/catering-specific
 * is data (CatalogueItem codes, categories, aliases).
 */

import type { JobSpec } from '../domain/jobspec';

export type UnitType = 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour';
export type Tier = {
  label: string;
  min: number;
  max: number | null;
  rate_sen: number;
  cost_sen: number | null;
};
export type Companion = {
  code: string;
  mode: 'per_job' | 'per_unit' | 'per_pax';
  qty?: number;
  ratio?: number;
};
export type Preset = {
  id: string;
  label: string;
  label_ms?: string;
  size?: { width_m: number; height_m: number };
  quantity?: number;
};

export type CatalogueItem = {
  code: string;
  name: string;
  name_ms?: string;
  category: string;
  unit_type: UnitType;
  unit_label: string;
  rate_sen: number;
  cost_sen: number | null;
  tier_basis: 'quantity' | 'pax' | 'days' | null;
  tiers: Tier[]; // sorted by min asc
  aliases: string[];
  is_package: boolean;
  presets: Preset[];
  companions: Companion[];
  rehearsal_applicable: boolean;
  ot_eligible: boolean;
  sort_order: number;
  inventory: { inventory_code: string; basis: 'quantity' | 'pax' | 'fixed'; qty_per: number }[];
};
export type Catalogue = {
  items: Record<string, CatalogueItem>;
  categoryOrder: Record<string, number>;
  /** from VerticalConfig.categories[].label (used in SST group labels) */
  categoryLabels: Record<string, string>;
  gearCategories: string[];
  crewCategories: string[];
};
export type ResolvedLine = {
  item: CatalogueItem;
  spec_line_id: string | null;
  origin: 'requested' | 'companion';
  quantity: number;
  days: number;
  hours: number | null;
  pax: number | null;
  size: { width_m: number; height_m: number } | null;
  parent_codes: string[];
};

export type RuleSet = {
  /**
   * SST is per workspace AND per line category (RMCD rates differ: rental of
   * tangible assets 6% from 1 Jan 2026, most other taxable services 8%,
   * F&B 6%). Every rate is data, flagged "confirm with TSL / accountant".
   */
  tax: {
    sst_registered: boolean; // false => no SST lines at all (many SMEs are below the threshold)
    label: string; // "SST"
    rate_bps_by_category: Record<string, number>; // e.g. { equipment: 600, crew: 800, transport: 800 }; 0 = exempt
    default_rate_bps: number; // categories not listed (incl. 'surcharge' fallbacks)
    confirm_note: string;
  } | null;
  deposit: { rate_bps: number; basis: 'subtotal' | 'total'; round_to_sen: number } | null; // 'subtotal' = pre-SST
  multiDay: { categories: string[]; tiers: { min_days: number; bps: number }[] } | null;
  rehearsal: {
    by_category: Record<string, number> /* bps of day rate, absent = not charged */;
    placement: 'before_show' | 'none';
  } | null;
  minimum: { subtotal_sen: number; label: string; category: string } | null; // MIN line is taxed as this category
  surcharges: {
    id: string;
    label: string;
    categories: string[];
    bps?: number;
    flat_sen?: number;
    when:
      | { type: 'always' }
      | { type: 'weekday'; days: number[] /* 0=Sun..6=Sat */ }
      | { type: 'date_range'; from: string; to: string }
      | { type: 'flag'; flag: string };
  }[];
  margin: { floor_bps: number } | null;
  overtime: { crew_day_hours: number; ot_item_code: string; ot_cost_per_hour_sen: number } | null;
};

export type QuoteLine = {
  key: string; // item code | 'REH:<category>' | 'SUR:<rule id>:<category>' | 'MIN'
  kind: 'item' | 'rehearsal' | 'surcharge' | 'minimum';
  item_code: string | null;
  name: string;
  category: string;
  unit_type: UnitType | null;
  unit_label: string | null;
  quantity: number;
  days: number | null;
  hours: number | null;
  pax: number | null;
  size: { width_m: number; height_m: number } | null;
  tier_label: string | null;
  unit_rate_sen: number;
  gross_sen: number;
  discount_sen: number;
  discount_bps: number;
  amount_sen: number; // amount = gross - discount
  cost_sen: number | null; // total cost for the line (null if unknown)
  origin: 'requested' | 'companion' | 'rule';
  spec_line_id: string | null;
  parent_codes: string[];
  explanation: string;
  explanation_ms: string;
  components?: {
    item_code: string;
    name: string;
    per_day_sen: number;
    days: number;
    bps: number;
    amount_sen: number;
  }[];
};
export type UnpricedLine = {
  spec_line_id: string;
  free_text: string;
  item_ref: string | null;
  reason: 'UNKNOWN_ITEM' | 'MISSING_QUANTITY' | 'MISSING_SIZE' | 'MISSING_PAX_FOR_TIER' | 'MISSING_HOURS';
};
export type Warning = {
  code: string;
  severity: 'info' | 'warn' | 'block';
  message: string;
  message_ms: string;
  data?: Record<string, unknown>;
};

export type QuoteTotals = {
  subtotal_sen: number;
  discount_total_sen: number;
  sst_registered: boolean;
  tax_lines: {
    label: string;
    rate_bps: number;
    categories: string[];
    taxable_sen: number;
    tax_sen: number;
  }[]; // one per distinct rate > 0
  taxable_sen: number;
  tax_sen: number; // tax_sen = Σ tax_lines.tax_sen
  total_sen: number;
  deposit_rate_bps: number;
  deposit_basis: 'subtotal' | 'total' | null;
  deposit_required_sen: number;
  amount_paid_sen: number;
  deposit_outstanding_sen: number;
  balance_due_sen: number;
};

export type MarginReport = {
  revenue_sen: number;
  cost_sen: number;
  margin_bps: number;
  floor_bps: number;
  /** share of revenue whose cost is known */
  covered_revenue_bps: number;
  uncharged_ot: { crew_hours: number; est_cost_sen: number; suggested_price_sen: number } | null;
  below_floor: boolean;
  message: string | null;
  message_ms: string | null;
};

export type CapacityReport = {
  rows: {
    inventory_code: string;
    name: string;
    date: string;
    owned: number;
    allocated_confirmed: number;
    allocated_tentative: number;
    needed: number;
    available: number; // owned - allocated_confirmed - allocated_tentative
    shortfall: number; // max(0, needed - available)
    status: 'ok' | 'tight' | 'tentative_conflict' | 'clash';
    blocking_bookings: string[];
  }[];
  items: {
    inventory_code: string;
    name: string;
    worst_status: 'ok' | 'tight' | 'tentative_conflict' | 'clash';
    max_shortfall: number;
    dates_short: string[];
    subrent: { quantity: number; unit_cost_sen: number; total_cost_sen: number; supplier_label: string } | null;
    message: string;
    message_ms: string;
  }[];
  has_clash: boolean;
};

export type QuoteResult = {
  engine_version: string;
  currency: 'MYR';
  show_dates: string[];
  rehearsal_dates: string[];
  show_days: number;
  rehearsal_days: number;
  lines: QuoteLine[];
  unpriced: UnpricedLine[];
  totals: QuoteTotals;
  warnings: Warning[];
  gear_list: { code: string; name: string; quantity: number; unit_label: string }[];
  crew_list: { code: string; name: string; quantity: number; show_days: number; rehearsal_days: number }[];
  margin: MarginReport | null;
  capacity: CapacityReport | null;
  can_approve: boolean; // false if any unpriced line or any 'block' warning
};

// Re-export domain types the engine needs in signatures.
export type { JobSpec };
