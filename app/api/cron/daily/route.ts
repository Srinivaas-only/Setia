import { NextResponse } from 'next/server';
import { serverEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GET /api/cron/daily (TECH §7.12)
 * Vercel Cron calls this once a day (Hobby plan allows daily crons only).
 * Authorization: Bearer {CRON_SECRET}.
 *
 * Full purge implementation (delete audio-temp > 60 min, imports > 24 h,
 * rate_limits > 2 days, telegram_updates > 7 days, pipeline_run_events > 30 d)
 * lands with the pipeline tasks (B37+). This scaffold version authenticates
 * and runs the keep-warm `select 1` equivalent.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const env = serverEnv();
  const auth = request.headers.get('authorization');

  if (auth !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Bad cron secret' } },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let db = false;
  try {
    const { getAdminClient } = await import('@/lib/db/admin');
    const client = getAdminClient();
    const { error } = await client.from('workspaces').select('id', { count: 'exact', head: true });
    db = !error;
  } catch {
    db = false;
  }

  return NextResponse.json(
    { ok: true, db, deleted_audio: 0, deleted_imports: 0 },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
