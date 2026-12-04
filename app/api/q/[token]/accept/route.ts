/**
 * POST /api/q/:token/accept — TECH §7.8/§8.9, B76. Public.
 * Body { version: int } → records quote_acceptances + event
 * quote.accepted (actor client) → 200; 409 if the version is not the
 * latest approved; 404 for unknown tokens (no existence leaks); 429 when
 * the `q:{token}` 10/h limit is hit (§11.4). The ip_hash column stores
 * sha256(ip + IP_HASH_SALT), never the raw IP. Demo-preview tokens are
 * NOT persisted (sandbox is stateless — no accept rows, no events).
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';
import { quoteAcceptAllowed, callerIp } from '@/lib/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ version: z.number().int().positive() });

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  try {
    const { token } = await ctx.params;

    // sandbox demo-preview: stateless — never persist an acceptance
    if (token === 'demo-preview') {
      return NextResponse.json(
        { ok: true, demo: true, accepted_at: new Date().toISOString() },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }

    // rate limit: q:{token} 10/h (§11.4) — fail-open on RPC error like the
    // other limit helpers (availability over strictness for the demo)
    const allowed = await quoteAcceptAllowed(token);
    if (!allowed) {
      return errorResponse(429, 'RATE_LIMITED', 'Too many attempts — try again later.', 'Terlalu banyak cubaan — cuba lagi nanti.', 3600);
    }

    const db = getAdminClient();
    const { data: job } = await db
      .from('jobs')
      .select('id, workspace_id, approved_version_id')
      .eq('public_token', token)
      .maybeSingle();
    if (!job) return errorResponse(404, 'NOT_FOUND', 'This link is not valid.', 'Pautan ini tidak sah.');
    const jobRow = job as { id: string; workspace_id: string; approved_version_id: string | null };

    const { data: version } = await db
      .from('quote_versions')
      .select('id, version')
      .eq('id', jobRow.approved_version_id ?? '')
      .maybeSingle();
    const versionRow = version as { id: string; version: number } | null;

    if (!versionRow || versionRow.version !== parsed.data.version) {
      return errorResponse(409, 'STALE_VERSION', 'A newer quotation was issued — open the latest link.', 'Sebut harga lebih baru dikeluarkan — buka pautan terkini.');
    }

    // idempotent double-tap: unique per quote_version_id
    const { data: existing } = await db
      .from('quote_acceptances')
      .select('accepted_at')
      .eq('quote_version_id', versionRow.id)
      .maybeSingle();
    if (existing) {
      const ea = existing as { accepted_at: string };
      return NextResponse.json({ ok: true, accepted_at: ea.accepted_at }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const ipHash = createHash('sha256').update(`${callerIp(request)}${serverEnv().IP_HASH_SALT}`).digest('hex');
    const acceptedAt = new Date().toISOString();
    const { data: acceptance } = await db
      .from('quote_acceptances')
      .insert({
        workspace_id: jobRow.workspace_id,
        quote_version_id: versionRow.id,
        accepted_at: acceptedAt,
        ip_hash: ipHash,
      })
      .select('accepted_at')
      .single();

    await db.from('events').insert({
      workspace_id: jobRow.workspace_id,
      job_id: jobRow.id,
      type: 'quote.accepted',
      source: 'real_user', // server-set; actor is the client
      payload: { job_id: jobRow.id, version: versionRow.version },
    });

    return NextResponse.json(
      { ok: true, accepted_at: (acceptance as { accepted_at: string } | null)?.accepted_at ?? acceptedAt },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/q/:token/accept');
  }
}
