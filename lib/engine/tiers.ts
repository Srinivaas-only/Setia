/**
 * tiers.ts — selectTier (TECH §5.3 step 5).
 * Tiers are whole-quantity (not marginal): 21 sqm all at tier B.
 */

import type { CatalogueItem, Tier, Warning } from './types';

export function selectTier(
  item: CatalogueItem,
  basisValue: number,
): { tier: Tier | null; warning?: Warning } {
  if (item.tier_basis === null || item.tiers.length === 0) return { tier: null };

  const sorted = [...item.tiers].sort((a, b) => a.min - b.min);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  // Below the first tier's min: use the first tier + BELOW_TIER_MIN (info)
  if (basisValue < first.min) {
    return {
      tier: first,
      warning: {
        code: 'BELOW_TIER_MIN',
        severity: 'info',
        message: `${basisValue} is below the minimum for tier ${first.label} of ${item.name}.`,
        message_ms: `${basisValue} di bawah minimum untuk tier ${first.label} bagi ${item.name}.`,
      },
    };
  }

  // Pick the tier with min <= v <= (max ?? Infinity)
  for (const t of sorted) {
    if (basisValue >= t.min && (t.max === null || basisValue <= t.max)) {
      return { tier: t };
    }
  }

  // Above the last tier's max: use the last tier + ABOVE_TIER_MAX (warn)
  return {
    tier: last,
    warning: {
      code: 'ABOVE_TIER_MAX',
      severity: 'warn',
      message: `1 package may not cover ${basisValue} ${item.unit_label} of ${item.name}.`,
      message_ms: `1 pakej mungkin tidak cukup untuk ${basisValue} ${item.unit_label} bagi ${item.name}.`,
    },
  };
}
