/**
 * lib/api/envelope.ts — route error envelope + magic bytes + request guards
 * (TECH §7.0 common rules, §11.1, B39).
 *
 * Every error: { error: { code, message, message_ms?, retry_after_s? } }.
 * All responses no-store. Money never appears here (money is engine-only).
 */

import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/db/auth';

export function errorResponse(
  status: number,
  code: string,
  message: string,
  messageMs?: string,
  retryAfterS?: number,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(messageMs ? { message_ms: messageMs } : {}),
        ...(retryAfterS !== undefined ? { retry_after_s: retryAfterS } : {}),
      },
    },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}

/** Map thrown errors (HttpError or unknown) to the envelope. */
export function catchToEnvelope(err: unknown, route: string): NextResponse {
  if (err instanceof HttpError) {
    return errorResponse(err.status, err.code, err.message);
  }
  console.error(JSON.stringify({ level: 'error', msg: 'route_error', route, detail: (err as Error).message }));
  return errorResponse(500, 'INTERNAL', 'Something went wrong. Try again.', 'Ada masalah. Cuba lagi.');
}

/** Magic bytes for audio upload validation (TECH §11.1). */
const MAGIC: { mime: string; bytes: number[]; offset: number }[] = [
  { mime: 'audio/ogg', bytes: [0x4f, 0x67, 0x67, 0x53], offset: 0 }, // OggS
  { mime: 'audio/webm', bytes: [0x1a, 0x45, 0xdf, 0xa3], offset: 0 }, // EBML
  { mime: 'audio/mp4', bytes: [0x66, 0x74, 0x79, 0x70], offset: 4 }, // ftyp
  { mime: 'audio/wav', bytes: [0x52, 0x49, 0x46, 0x46], offset: 0 }, // RIFF
  { mime: 'audio/mpeg', bytes: [0x49, 0x44, 0x33], offset: 0 }, // ID3
  { mime: 'audio/mpeg', bytes: [0xff, 0xfb], offset: 0 }, // MPEG frame
];

/** Validate audio magic bytes; returns the detected mime or null. */
export function detectAudioMime(buf: Uint8Array): string | null {
  for (const m of MAGIC) {
    if (buf.length >= m.offset + m.bytes.length) {
      let ok = true;
      for (let i = 0; i < m.bytes.length; i++) {
        if (buf[m.offset + i] !== m.bytes[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return m.mime;
    }
  }
  return null;
}
