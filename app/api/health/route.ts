import { NextResponse } from 'next/server';
import { serverEnv } from '@/lib/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/health (TECH §11.7)
 * Shallow: returns ok without touching the DB.
 * ?deep=1: forces a real DB read (keep-warm target; Supabase free projects
 * pause after 7 idle days — NFR-8).
 * ILMU check: GET {ILMU_BASE_URL}/models, cached 60 s.
 * Telegram webhook check: getWebhookInfo, cached 5 min.
 */

let ilmuCache: { at: number; ok: boolean; models: string[] } | null = null;

async function checkIlmu(): Promise<{ ok: boolean; models: string[] }> {
  const env = serverEnv();
  const now = Date.now();
  if (ilmuCache && now - ilmuCache.at < 60_000) {
    return { ok: ilmuCache.ok, models: ilmuCache.models };
  }
  if (!env.ILMU_API_KEY) {
    // No key configured (local dev / CI): report unset rather than fail.
    ilmuCache = { at: now, ok: false, models: [] };
    return { ok: false, models: [] };
  }
  try {
    const res = await fetch(`${env.ILMU_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${env.ILMU_API_KEY}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = (await res.json()) as { data?: { id?: string }[] };
    const models = (data.data ?? []).map((m) => m.id ?? '').filter(Boolean);
    ilmuCache = { at: now, ok: true, models };
    return { ok: true, models };
  } catch {
    ilmuCache = { at: now, ok: false, models: [] };
    return { ok: false, models: [] };
  }
}

let tgCache: { at: number; webhookSet: boolean } | null = null;

async function checkTelegram(): Promise<boolean> {
  const env = serverEnv();
  const now = Date.now();
  if (tgCache && now - tgCache.at < 300_000) return tgCache.webhookSet;
  if (!env.TELEGRAM_BOT_TOKEN) {
    tgCache = { at: now, webhookSet: false };
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getWebhookInfo`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = (await res.json()) as { result?: { url?: string } };
    const set = Boolean(data.result?.url);
    tgCache = { at: now, webhookSet: set };
    return set;
  } catch {
    tgCache = { at: now, webhookSet: false };
    return false;
  }
}

async function checkDb(): Promise<boolean> {
  // Deep DB read via Supabase REST (a `select 1`-equivalent: fetch workspaces count).
  // Imported lazily so the shallow health check never pays the Supabase import cost.
  try {
    const { getAdminClient } = await import('@/lib/db/admin');
    const client = getAdminClient();
    const { error } = await client.from('workspaces').select('id', { count: 'exact', head: true });
    return !error;
  } catch {
    return false;
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const deep = url.searchParams.get('deep') === '1';

  const [ilmu, telegram] = await Promise.all([checkIlmu(), checkTelegram()]);
  const db = deep ? await checkDb() : null; // shallow: unknown, not checked

  return NextResponse.json(
    {
      db: deep ? (db ? 'ok' : 'fail') : 'unchecked',
      ilmu: ilmu.ok
        ? 'ok'
        : envHasIlmuKey()
          ? 'fail'
          : 'unset',
      ilmu_models: {
        'ilmu-mini-v3.3': ilmu.models.includes('ilmu-mini-v3.3'),
        'ilmu-asr-v4.2': ilmu.models.includes('ilmu-asr-v4.2'),
        'ilmu-vision-v1.3': ilmu.models.includes('ilmu-vision-v1.3'),
      },
      telegram_webhook: telegram ? 'set' : serverEnv().TELEGRAM_BOT_TOKEN ? 'unset' : 'no_token',
      version: process.env.npm_package_version ?? '1.0.0',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

function envHasIlmuKey(): boolean {
  return Boolean(serverEnv().ILMU_API_KEY);
}
