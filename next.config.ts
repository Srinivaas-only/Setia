import type { NextConfig } from 'next';

/**
 * Security headers per TECH_SPEC §11.1.
 * CSP allows Supabase URL + websocket for realtime; blob: for MediaRecorder.
 * The SUPABASE_URL is baked from env at build time.
 */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321';
let supabaseHost: string;
try {
  supabaseHost = new URL(supabaseUrl).host;
} catch {
  supabaseHost = 'localhost:54321';
}

const nextConfig: NextConfig = {
  // @react-pdf/renderer is on Next 15's default serverExternalPackages list —
  // it must NOT be bundled. Explicit for clarity (TECH §6.1 note, RESEARCH §5).
  // pdfkit external too: @react-pdf/font eagerly preloads Helvetica, and
  // pdfkit's dynamic require('./standard-fonts/Helvetica.cjs') cannot be
  // bundled or traced reliably — external + fully traced is deterministic.
  serverExternalPackages: ['@react-pdf/renderer', 'pdfkit'],
  // The mock provider reads fixtures/ at runtime (sandbox sample caching,
  // TECH §6.1). __dirname resolves inside .next/server; the fixture files
  // live at the project root and must be traced into the serverless bundle
  // (on Vercel, cwd-only lookups miss them → EXTRACTION_FAILED for samples).
  // pdfkit standard-fonts are dynamically require()d by @react-pdf/font's
  // eager Helvetica preload. The tracer misses the dynamic require, and the
  // symlink path form (node_modules/pdfkit/…) does not match where the
  // runtime module resolves (node_modules/.pnpm/pdfkit@x/… realpath), so
  // trace BOTH forms for every PDF-rendering route.
  outputFileTracingIncludes: {
    '/api/sandbox/**': [
      './fixtures/sandbox/**',
      './node_modules/pdfkit/js/standard-fonts/**',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**',
    ],
    '/api/telegram/webhook': [
      './node_modules/pdfkit/js/standard-fonts/**',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**',
    ],
    '/api/jobs/*/approve': [
      './node_modules/pdfkit/js/standard-fonts/**',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**',
    ],
    '/api/quotes/*/pdf': [
      './node_modules/pdfkit/js/standard-fonts/**',
      './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/standard-fonts/**',
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: [
              `default-src 'self'`,
              // Next.js hydration data scripts are inline; without
              // 'unsafe-inline' no client component hydrates (caught by
              // the B64 e2e suite). Spec §11.1 leaves script-src unset —
              // falling back to default-src broke every interactive page.
              `script-src 'self' 'unsafe-inline' 'unsafe-eval'`,
              `img-src 'self' data: blob: ${supabaseUrl}`,
              `media-src 'self' blob:`,
              `connect-src 'self' ${supabaseUrl} wss://${supabaseHost}`,
              `style-src 'self' 'unsafe-inline'`,
              `frame-ancestors 'none'`,
            ].join('; '),
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'microphone=(self)' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default nextConfig;
