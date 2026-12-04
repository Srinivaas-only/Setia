/**
 * lib/pdf/QuoteDocument.tsx — A4 quotation PDF (TECH §8.11, B40).
 * Header (logo/name/address/QUOTATION/{slug}-{job}-v{n}/date/client),
 * grouped table (description, qty, days, rate, amount; explanations 8pt
 * grey), totals block (one row per SST rate group, Balance due before
 * load-out), assumptions, terms, "Payment details will be sent separately."
 * Footer: version, page x/y. Inter font. BM labels when pdf.language=ms.
 *
 * Money rule: amounts are formatted from *_sen via formatRM only.
 */

import React from 'react';
import { Document, Page, Text, View, StyleSheet, Font } from '@react-pdf/renderer';
import type { QuoteResult } from '@/lib/engine/types';
import { formatRM } from '@/lib/engine/money';
import type { JobSpec } from '@/lib/domain/jobspec';

// Inter (embedded). register() is idempotent; the TTFs ship in the
// inter-font package's ttf/ directory and are traced into the serverless
// bundle via outputFileTracingIncludes (next.config.ts). Loaded via fs at
// runtime — webpack has no loader for binary .ttf, so require() would fail
// the build. Falls back to Helvetica metrics if resolution misses.
function loadInterTtf(filename: string): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    const candidates = [
      path.resolve(__dirname, '../../node_modules/inter-font/ttf', filename), // dev/vitest (lib/pdf at repo root)
      path.resolve(process.cwd(), 'node_modules/inter-font/ttf', filename), // serverless (traced to cwd)
    ];
    // pnpm serverless layout: traced files land at node_modules/.pnpm/inter-font@x/node_modules/…
    const pnpmRoot = path.join(process.cwd(), 'node_modules', '.pnpm');
    try {
      for (const d of fs.readdirSync(pnpmRoot)) {
        if (d.startsWith('inter-font@')) {
          candidates.push(path.join(pnpmRoot, d, 'node_modules', 'inter-font', 'ttf', filename));
        }
      }
    } catch {
      // no .pnpm dir — fine
    }
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return fs.readFileSync(c).toString('base64');
      }
    }
    return null;
  } catch {
    return null;
  }
}

const interRegular = loadInterTtf('Inter-Regular.ttf');
const interBoldTtf = loadInterTtf('Inter-Bold.ttf');

if (interRegular && interBoldTtf) {
  Font.register({
    family: 'Inter',
    fonts: [
      { src: `data:font/ttf;base64,${interRegular}` },
      { src: `data:font/ttf;base64,${interBoldTtf}`, fontWeight: 700 },
    ],
  });
} else {
  // Helvetica fallback. Bundled pdfkit cannot load its standard fonts from
  // disk ("Cannot load the standard font \"Helvetica\"…") — register the
  // font data modules directly via pdfkit's registerStdFonts so the
  // fallback works in a serverless bundle too.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfkit = require('pdfkit') as { registerStdFonts: (...fonts: unknown[]) => void };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const helv = require('pdfkit/standard-fonts/Helvetica') as unknown;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const helvBold = require('pdfkit/standard-fonts/HelveticaBold') as unknown;
    pdfkit.registerStdFonts(helv, helvBold);
  } catch {
    // best effort — if this fails the fallback may not work in serverless
  }
  Font.register({ family: 'Inter', fonts: [{ src: 'Helvetica' }, { src: 'Helvetica-Bold', fontWeight: 700 }] });
}

const styles = StyleSheet.create({
  page: { padding: 36, fontSize: 10, fontFamily: 'Inter', color: '#111827' },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  headerLeft: { flexDirection: 'column', width: '60%' },
  businessName: { fontSize: 16, fontWeight: 700 },
  addressLine: { fontSize: 9, color: '#6b7280' },
  quoteTitle: { fontSize: 20, fontWeight: 700, textAlign: 'right' },
  quoteMeta: { fontSize: 9, color: '#6b7280', textAlign: 'right' },
  eventSummary: { marginBottom: 14, fontSize: 10 },
  tableHeader: { flexDirection: 'row', backgroundColor: '#f3f4f6', padding: 6, fontWeight: 700, fontSize: 9 },
  row: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 6, fontSize: 9, borderBottomWidth: 0.5, borderBottomColor: '#e5e7eb' },
  cellDesc: { width: '44%' },
  cellQty: { width: '12%', textAlign: 'right' },
  cellDays: { width: '10%', textAlign: 'right' },
  cellRate: { width: '16%', textAlign: 'right' },
  cellAmount: { width: '18%', textAlign: 'right' },
  categoryLabel: { fontWeight: 700, marginTop: 8, marginBottom: 2, fontSize: 9, textTransform: 'uppercase' },
  explanation: { fontSize: 8, color: '#9ca3af', marginVertical: 1 },
  totalsBlock: { marginTop: 12, alignSelf: 'flex-end', width: '55%' },
  totalsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2, fontSize: 10 },
  totalsBold: { fontWeight: 700 },
  terms: { marginTop: 16, fontSize: 8, color: '#6b7280' },
  paymentLine: { marginTop: 6, fontSize: 9 },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 8, color: '#9ca3af' },
});

export type QuoteDocumentProps = {
  slug: string;
  jobShortId: string;
  version: number;
  businessName: string;
  addressLine: string;
  accentHex?: string;
  dateLabel: string;
  clientLabel: string;
  spec: JobSpec;
  result: QuoteResult;
  language: 'en' | 'ms';
  terms: string[];
  showExplanations: boolean;
};

const L = (en: string, ms: string, lang: 'en' | 'ms'): string => (lang === 'ms' ? ms : en);

export function QuoteDocument(props: QuoteDocumentProps): React.ReactElement {
  const { spec, result, language, showExplanations } = props;
  const t = result.totals;

  // group lines by category, in catalogue order
  const byCategory = new Map<string, typeof result.lines>();
  for (const line of result.lines) {
    const list = byCategory.get(line.category) ?? [];
    list.push(line);
    byCategory.set(line.category, list);
  }

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.businessName}>{props.businessName}</Text>
            {props.addressLine ? <Text style={styles.addressLine}>{props.addressLine}</Text> : null}
          </View>
          <View>
            <Text style={styles.quoteTitle}>
              {L('QUOTATION', 'SEBUT HARGA', language)}
            </Text>
            <Text style={styles.quoteMeta}>
              {props.slug.toUpperCase()}-{props.jobShortId}-v{props.version}
            </Text>
            <Text style={styles.quoteMeta}>{props.dateLabel}</Text>
            <Text style={styles.quoteMeta}>{props.clientLabel}</Text>
          </View>
        </View>

        {/* Event summary */}
        <View style={styles.eventSummary}>
          <Text style={{ fontWeight: 700 }}>{spec.title}</Text>
          <Text>
            {spec.show_dates.join(' · ')}
            {spec.venue ? ` · ${spec.venue.label}` : ''}
            {spec.pax !== null ? ` · ${spec.pax} ${L('pax', 'pax', language)}` : ''}
          </Text>
        </View>

        {/* Table header */}
        <View style={styles.tableHeader}>
          <Text style={styles.cellDesc}>{L('Description', 'Keterangan', language)}</Text>
          <Text style={styles.cellQty}>{L('Qty', 'Ktr', language)}</Text>
          <Text style={styles.cellDays}>{L('Days', 'Hari', language)}</Text>
          <Text style={styles.cellRate}>{L('Rate', 'Kadar', language)}</Text>
          <Text style={styles.cellAmount}>{L('Amount', 'Jumlah', language)}</Text>
        </View>

        {/* Lines grouped by category */}
        {Array.from(byCategory.entries()).map(([category, lines]) => (
          <View key={category} wrap={false}>
            <Text style={styles.categoryLabel}>{category}</Text>
            {lines.map((line) => (
              <View key={line.key} style={styles.row}>
                <Text style={styles.cellDesc}>
                  {line.name}
                  {showExplanations && line.explanation ? (
                    <Text style={styles.explanation}>{'\n'}{line.explanation}</Text>
                  ) : null}
                </Text>
                <Text style={styles.cellQty}>{line.quantity}</Text>
                <Text style={styles.cellDays}>{line.days ?? '—'}</Text>
                <Text style={styles.cellRate}>{line.unit_type ? formatRM(line.unit_rate_sen) : '—'}</Text>
                <Text style={styles.cellAmount}>{formatRM(line.amount_sen)}</Text>
              </View>
            ))}
          </View>
        ))}

        {/* Totals block (one row per SST rate group; Balance due before load-out) */}
        <View style={styles.totalsBlock}>
          <View style={styles.totalsRow}>
            <Text>{L('Subtotal', 'Subjumlah', language)}</Text>
            <Text>{formatRM(t.subtotal_sen)}</Text>
          </View>
          {t.discount_total_sen > 0 ? (
            <View style={styles.totalsRow}>
              <Text>{L('Discounts', 'Diskaun', language)}</Text>
              <Text>-{formatRM(t.discount_total_sen)}</Text>
            </View>
          ) : null}
          {t.sst_registered
            ? t.tax_lines.map((tl) => (
                <View key={tl.label} style={styles.totalsRow}>
                  <Text>{tl.label}</Text>
                  <Text>{formatRM(tl.tax_sen)}</Text>
                </View>
              ))
            : null}
          <View style={[styles.totalsRow, styles.totalsBold]}>
            <Text>{L('Total', 'Jumlah Besar', language)}</Text>
            <Text>{formatRM(t.total_sen)}</Text>
          </View>
          <View style={styles.totalsRow}>
            <Text>{L('Deposit required', 'Deposit diperlukan', language)}</Text>
            <Text>{formatRM(t.deposit_required_sen)}</Text>
          </View>
          {t.amount_paid_sen > 0 ? (
            <View style={styles.totalsRow}>
              <Text>{L('Paid', 'Dibayar', language)}</Text>
              <Text>{formatRM(t.amount_paid_sen)}</Text>
            </View>
          ) : null}
          <View style={[styles.totalsRow, styles.totalsBold]}>
            <Text>{L('Balance due before load-out', 'Baki sebelum load-out', language)}</Text>
            <Text>{formatRM(t.balance_due_sen)}</Text>
          </View>
        </View>

        {/* Assumptions + terms */}
        {spec.assumptions.length > 0 ? (
          <View style={styles.terms}>
            <Text style={{ fontWeight: 700, marginBottom: 2 }}>{L('Assumptions', 'Andaian', language)}</Text>
            {spec.assumptions.map((a) => (
              <Text key={a}>{`• ${a}`}</Text>
            ))}
          </View>
        ) : null}
        {props.terms.length > 0 ? (
          <View style={styles.terms}>
            {props.terms.map((term) => (
              <Text key={term}>{`• ${term}`}</Text>
            ))}
          </View>
        ) : null}
        <Text style={styles.paymentLine}>
          {L('Payment details will be sent separately.', 'Butiran bayaran akan dihantar berasingan.', language)}
        </Text>

        {/* Footer */}
        <View style={styles.footer} fixed>
          <Text>{`v${props.version} · ${props.dateLabel}`}</Text>
          <Text
            render={(page: { pageNumber?: number; totalPages?: number }) =>
              `${page.pageNumber ?? 1} / ${page.totalPages ?? 1}`
            }
          />
        </View>
      </Page>
    </Document>
  );
}
