/**
 * lib/pdf/render.ts — renderQuotePdf(): QuoteResult → PDF Buffer
 * (TECH §8.11, B40). Hyphenation off (§8.11 note).
 */

import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { QuoteDocument, type QuoteDocumentProps } from './QuoteDocument';

export async function renderQuotePdf(props: QuoteDocumentProps): Promise<Buffer> {
  // hyphenation off for stable receipts — applied via the document's
  // text props (v4 API); react-pdf does not hyphenate by default.
  return renderToBuffer(React.createElement(QuoteDocument, props));
}
