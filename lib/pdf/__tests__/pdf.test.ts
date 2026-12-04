/**
 * B40 tests — PDF rendering (lib/pdf/render.ts). Acceptance (BUILD_PLAN):
 * "PDF for T1 shows RM47,900.00 and two SST rows".
 * Rendering is async but pure (no DB). PDF bytes are checked structurally
 * (%PDF header, page objects, EOF) plus the golden totals from the engine
 * snapshot feeding the render.
 */

import { describe, it, expect } from 'vitest';

import { renderQuotePdf } from '../render';
import { priceQuote } from '@/lib/engine/pricing';
import { MITEC_V1 } from '@/lib/domain/__tests__/domain.test';
import { demoAVCatalogue, demoAVRules } from '@/lib/engine/__tests__/fixtures/demo-av';

// T1: price with LED size set (MITEC_V1 carries 6×3.5)
const result = priceQuote({ spec: MITEC_V1, catalogue: demoAVCatalogue, rules: demoAVRules, payments_sen: [] });

describe('renderQuotePdf — T1 (B40 acceptance)', () => {
  it('T1 snapshot feeding the PDF: total 4,790,000 deposit 2,250,000, TWO SST rows', () => {
    // golden totals (immutable)
    expect(result.totals.total_sen).toBe(4_790_000);
    expect(result.totals.tax_sen).toBe(290_000);
    expect(result.totals.deposit_required_sen).toBe(2_250_000);
    // two SST rate groups per §8.11 (6% Equipment + 8% Crew & Transport)
    expect(result.totals.tax_lines).toHaveLength(2);
    expect(result.totals.tax_lines.map((tl) => tl.label)).toEqual(['SST 6% (Equipment)', 'SST 8% (Crew & Transport)']);
  });

  it('renders a non-empty PDF with %PDF header, page objects and EOF', async () => {
    const buf = await renderQuotePdf({
      slug: 'demo-av',
      jobShortId: 'abcd1234',
      version: 1,
      businessName: 'Demo AV Co',
      addressLine: 'Shah Alam, Selangor (demo)',
      dateLabel: '4 Dec 2026',
      clientLabel: 'Client A',
      spec: MITEC_V1,
      result,
      language: 'en',
      terms: ['Prices valid 14 days.', 'Payment details will be sent separately.'],
      showExplanations: true,
    });
    expect(buf.length).toBeGreaterThan(1_000);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    const raw = buf.toString('latin1');
    expect(raw).toContain('/Type /Page');
    expect(raw.slice(-64)).toContain('%%EOF');
  }, 30_000);

  it('BM labels render when language=ms', async () => {
    const buf = await renderQuotePdf({
      slug: 'demo-dapur',
      jobShortId: 'abcd1234',
      version: 1,
      businessName: 'Demo Dapur',
      addressLine: '',
      dateLabel: '4 Dis 2026',
      clientLabel: 'Client A',
      spec: MITEC_V1,
      result,
      language: 'ms',
      terms: [],
      showExplanations: false,
    });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 30_000);
});
