/**
 * GET /api/bukti/stats — TECH §7.10, B65. Public.
 * Reads only events.source in ('real_user','real_revoiced') for
 * BUKTI_WORKSPACE_ID; headline numbers are real_user, real_revoiced
 * returned separately (revoiced: {quotes, changes}) with a disclosure
 * label; team_test / judge_sandbox / seed never counted (proven by
 * lib/db/__tests__/bukti.test.ts). Cache-Control: public, s-maxage=60,
 * stale-while-revalidate=300. 503 when BUKTI_WORKSPACE_ID is unset
 * (empty-state page shows "Live from 5 Dec 2026").
 */

import { NextResponse } from 'next/server';
import { buktiStats } from '@/lib/db/queries/bukti';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CACHE = 'public, s-maxage=60, stale-while-revalidate=300';

export async function GET(): Promise<NextResponse> {
  try {
    const stats = await buktiStats();
    if (!stats) {
      return NextResponse.json(
        { error: { code: 'NOT_CONFIGURED', message: 'Bukti workspace not configured yet.' } },
        { status: 503, headers: { 'Cache-Control': CACHE } },
      );
    }
    return NextResponse.json(stats, { headers: { 'Cache-Control': CACHE } });
  } catch {
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: 'Stats unavailable. Try again.' } },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
