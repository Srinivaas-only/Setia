/**
 * lib/engine public API (TECH §5.2). Pure TypeScript, no AI/DB/Next imports.
 */

export { ENGINE_VERSION } from './version';
export { priceQuote } from './pricing';
export { selectTier } from './tiers';
export { expandCompanions } from './companions';
export { checkCapacity, type CapacityInput } from './capacity';
export { diffQuotes, type QuoteDiff, type LineDelta } from './diff';
export { evaluateMargin } from './margin';
export { applyOps } from './apply-ops';
export { findAmbiguities, type Ambiguity } from './ambiguities';
// helpers (money.ts)
export { roundHalfUp, applyBps, formatRM, formatBps, parseRMInput } from './money';
// date helpers
export { addDays, eachDay, isWeekday, rangeOverlap, dayOfWeek, uniqueSorted } from './dates';
// types
export type {
  UnitType,
  Tier,
  Companion,
  Preset,
  CatalogueItem,
  Catalogue,
  ResolvedLine,
  RuleSet,
  QuoteLine,
  UnpricedLine,
  Warning,
  QuoteTotals,
  MarginReport,
  CapacityReport,
  QuoteResult,
} from './types';
