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
  serverExternalPackages: ['@react-pdf/renderer'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: [
              `default-src 'self'`,
              `img-src 'self' data: blob: ${supabaseUrl}`,
              `media-src 'self' blob:`,
              `connect-src 'self' ${supabaseUrl} wss://${supabaseHost}`,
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
