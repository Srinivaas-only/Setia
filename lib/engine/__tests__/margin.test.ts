import { describe, it, expect } from 'vitest';
import { priceQuote } from '../pricing';
import { demoAVCatalogue, demoAVRules } from './fixtures/demo-av';
import { MITEC_V1 } from '../../domain/__tests__/domain.test';

// T1 margin assertions already in rehearsal.test.ts (7193 bps, not below floor).

// T14 — margin guardrail + uncharged overtime (TECH §5.10)
describe('T14 — margin guardrail + uncharged overtime', () => {
  it('CRW-AUDIO 2, 1 day, hours_per_day 14: margin 875 bps, below floor, OT 8 crew-hours, exact message', () => {
    const spec = {
      ...MITEC_V1,
      hours_per_day: 14,
      lines: [
        {
          id: 'l1',
          item_ref: 'CRW-AUDIO',
          free_text: 'sound engineer',
          quantity: 2,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.9,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
    const m = r.margin!;

    // Revenue 160,000; known cost 110,000
    expect(m.revenue_sen).toBe(160000);
    // Uncharged OT: 2 crew × (14 − 10) h × 1 day = 8 crew-hours,
    // est cost 8 × 4,500 = 36,000 → total cost 146,000
    expect(m.cost_sen).toBe(146000);
    expect(m.uncharged_ot).toEqual({
      crew_hours: 8,
      est_cost_sen: 36000,
      suggested_price_sen: 48000, // 8 × 6,000
    });
    // Margin = (160,000 − 146,000) × 10000 / 160,000 = 875 bps
    expect(m.margin_bps).toBe(875);
    expect(m.below_floor).toBe(true); // floor 2500

    expect(m.message).toBe(
      "This quote's margin is 8.8%, below your usual 25%. Crew overtime isn't charged (8 crew-hours, about RM480.00).",
    );
  });

  it('no OT warning when hours_per_day within crew_day_hours', () => {
    const spec = {
      ...MITEC_V1,
      hours_per_day: 10,
      lines: [
        {
          id: 'l1',
          item_ref: 'CRW-AUDIO',
          free_text: 'sound engineer',
          quantity: 2,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.9,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 2,
    };
    const r = priceQuote({ spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
    expect(r.margin!.uncharged_ot).toBeNull();
  });

  it('no OT warning when the OT item is already on the quote', () => {
    const spec = {
      ...MITEC_V1,
      hours_per_day: 14,
      lines: [
        {
          id: 'l1',
          item_ref: 'CRW-AUDIO',
          free_text: 'sound engineer',
          quantity: 2,
          size: null,
          preset_id: null,
          days: null,
          hours: null,
          pax: null,
          notes: null,
          confidence: 0.9,
          origin: 'extracted' as const,
        },
        {
          id: 'l2',
          item_ref: 'CRW-OT',
          free_text: 'overtime',
          quantity: 8,
          size: null,
          preset_id: null,
          days: null,
          hours: 1,
          pax: null,
          notes: null,
          confidence: 0.9,
          origin: 'extracted' as const,
        },
      ],
      next_line_seq: 3,
    };
    const r = priceQuote({ spec, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });
    expect(r.margin!.uncharged_ot).toBeNull();
  });
});
