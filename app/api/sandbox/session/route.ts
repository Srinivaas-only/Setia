/**
 * POST /api/sandbox/session — TECH §7.9, B60. Public, stateless.
 * → { session_token (HMAC {sid, iat}, 24 h), companies, samples }.
 * Samples are the s1–s7 fixture metadata (id, company, title, language,
 * transcript_preview, needs_state) — no audio, no DB row for the session.
 */

import { NextResponse } from 'next/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { signSessionToken } from '@/lib/pipeline/sandbox';
import { serverEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SampleMeta = {
  id: string;
  company: string;
  title: string;
  language: string;
  audio_url: string | null;
  transcript_preview: string;
  needs_state?: 'mitec_v1' | 'kenduri_v1';
};

const NEEDS_STATE: Record<string, 'mitec_v1' | 'kenduri_v1'> = {
  s4: 'mitec_v1',
  s6: 'kenduri_v1',
  s7: 'mitec_v1',
};

function loadSamples(): SampleMeta[] {
  const dir = path.join(process.cwd(), 'fixtures', 'sandbox');
  const files = ['s1-manglish-promoter', 's2-bm-agency', 's3-vague-led', 's4-change-order', 's5-kenduri', 's6-caterer-change', 's7-date-move'];
  const out: SampleMeta[] = [];
  for (const f of files) {
    try {
      const s = JSON.parse(readFileSync(path.join(dir, `${f}.json`), 'utf8')) as {
        id: string;
        company: string;
        title: string;
        language: string;
        audio_url?: string;
        transcript: string;
      };
      out.push({
        id: s.id,
        company: s.company,
        title: s.title,
        language: s.language,
        audio_url: s.audio_url ?? null,
        transcript_preview: s.transcript.slice(0, 120),
        ...(NEEDS_STATE[s.id] ? { needs_state: NEEDS_STATE[s.id] } : {}),
      });
    } catch {
      // fixture missing — skip rather than break the session
    }
  }
  return out;
}

export async function POST(_request: Request): Promise<NextResponse> {
  const sid = randomUUID();
  const token = signSessionToken(sid, Date.now(), serverEnv().SANDBOX_SECRET);

  return NextResponse.json(
    {
      session_token: token,
      companies: [
        { slug: 'demo-av', name: 'Demo AV Co' },
        { slug: 'demo-dapur', name: 'Demo Dapur' },
      ],
      samples: loadSamples(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
