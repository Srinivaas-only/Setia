/**
 * POST /api/workspaces/:id/telegram-code — TECH §7.12, B41.
 * Owner-only. → { code: '493027', deep_link, expires_at } (15 min,
 * 6 digits, single use).
 */

import { NextResponse } from 'next/server';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { serverEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    void request;
    const { id: workspaceId } = await ctx.params;
    const membership = await assertMember(workspaceId, ['owner']);

    const env = serverEnv();
    if (!env.TELEGRAM_BOT_TOKEN && !env.TELEGRAM_BOT_USERNAME) {
      return errorResponse(503, 'TELEGRAM_NOT_CONFIGURED', 'Telegram is not configured.', 'Telegram tidak dikonfigurasi.');
    }

    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

    const db = getAdminClient();
    const { error: codeErr } = await db.from('telegram_link_codes').insert({
      code,
      workspace_id: workspaceId,
      user_id: membership.user_id,
      expires_at: expiresAt,
    });
    if (codeErr) return errorResponse(500, 'INTERNAL', 'Could not create a code — try again.', 'Tidak dapat cipta kod — cuba lagi.');
    await db.from('events').insert({
      workspace_id: workspaceId,
      type: 'telegram.code_issued',
      source: membership.is_team ? 'team_test' : 'real_user',
      payload: { code_issued: true },
    });

    const botUsername = env.TELEGRAM_BOT_USERNAME || 'SetiaxBOT';
    return NextResponse.json(
      {
        code,
        deep_link: `https://t.me/${botUsername}?start=${code}`,
        expires_at: expiresAt,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/workspaces/:id/telegram-code');
  }
}
