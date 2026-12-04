/**
 * lib/db/queries/bukti.ts — /bukti stats (TECH §7.10, B65).
 *
 * Headline numbers come ONLY from events with source='real_user' in
 * BUKTI_WORKSPACE_ID; 'real_revoiced' counts are returned separately and
 * shown with a disclosure label; 'team_test', 'judge_sandbox' and 'seed'
 * are NEVER counted. The pure reducer (aggregateBukti) is unit-tested
 * with synthetic rows, including the acceptance test: sandbox approvals
 * and team_test quotes leave every TSL number unchanged (0).
 *
 * Money rule: total_rm_quoted_sen is a Σ of engine-computed *_sen.
 */

import { getAdminClient } from '../admin';
import { serverEnv } from '@/lib/env';

export type BuktiEventRow = {
  type: string;
  source: string;
  created_at: string; // ISO
  payload: Record<string, unknown>;
};

export type BuktiStats = {
  workspace_label: string;
  since: string;
  updated_at: string;
  quotes_generated: number;
  quotes_approved: number;
  change_orders: number;
  questions_asked: number;
  clashes_raised: number;
  subrental_alerts: number;
  total_rm_quoted_sen: number;
  median_minutes_to_approval: number | null;
  baseline_median_minutes: number | null;
  extraction_accuracy: { fields_marked: number; correct: number; pct_bps: number } | null;
  daily: { date: string; quotes: number; changes: number }[];
  sandbox_runs_excluded: number;
  revoiced: { quotes: number; changes: number };
};

// Event type names per the §11.6 catalogue as written by the pipeline.
const TYPE = {
  versionCreated: 'quote.version_created',
  approval: 'approval.granted',
  change: 'change.applied',
  question: 'question.asked',
  clash: 'capacity.clash_detected',
  subrental: 'subrental.drafted',
  extractionMark: 'extraction.field_marked',
} as const;

const COUNTED_SOURCES = new Set(['real_user', 'real_revoiced']);

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/**
 * Pure reducer over the workspace's events rows (already filtered to the
 * workspace). Only COUNTED_SOURCES rows move numbers; the sandbox counter
 * counts judge_sandbox rows for the disclosure line.
 */
export function aggregateBukti(
  events: BuktiEventRow[],
  opts: {
    since: string;
    totalQuotedSen: number; // Σ latest approved version totals (computed by caller)
    approvalMinutes: number[]; // v1: inbound received_at → approval approved_at
    baselineMedianMinutes: number | null;
  },
): BuktiStats {
  const dailyMap = new Map<string, { quotes: number; changes: number }>();
  let quotesGenerated = 0;
  let quotesApproved = 0;
  let changeOrders = 0;
  let questionsAsked = 0;
  let clashes = 0;
  let subrentalAlerts = 0;
  let fieldsMarked = 0;
  let fieldsCorrect = 0;
  let sandboxRuns = 0;
  let revoicedQuotes = 0;
  let revoicedChanges = 0;

  for (const e of events) {
    if (e.source === 'judge_sandbox') {
      sandboxRuns += 1;
      continue;
    }
    if (!COUNTED_SOURCES.has(e.source)) continue; // team_test / seed / others: never counted

    const isRealUser = e.source === 'real_user';
    const day = e.created_at.slice(0, 10);
    const bucket = dailyMap.get(day) ?? { quotes: 0, changes: 0 };

    switch (e.type) {
      case TYPE.versionCreated: {
        const v1 = e.payload.version === 1 || e.payload.version === undefined;
        if (v1) {
          // headline = real_user only; revoiced is disclosed separately
          if (isRealUser) quotesGenerated += 1;
          else revoicedQuotes += 1;
          bucket.quotes += 1; // 14-day activity chart: both sources
        }
        break;
      }
      case TYPE.approval:
        if (isRealUser) quotesApproved += 1;
        break;
      case TYPE.change:
        if (isRealUser) changeOrders += 1;
        else revoicedChanges += 1;
        bucket.changes += 1;
        break;
      case TYPE.question:
        if (isRealUser) questionsAsked += 1;
        break;
      case TYPE.clash:
        if (isRealUser) clashes += 1;
        break;
      case TYPE.subrental:
        if (isRealUser) subrentalAlerts += 1;
        break;
      case TYPE.extractionMark:
        if (isRealUser) {
          fieldsMarked += 1;
          if (e.payload.correct === true) fieldsCorrect += 1;
        }
        break;
      default:
        break;
    }
    dailyMap.set(day, bucket);
  }

  const daily = [...dailyMap.entries()]
    .map(([date, v]) => ({ date, quotes: v.quotes, changes: v.changes }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  return {
    workspace_label: 'Team Sound & Light',
    since: opts.since,
    updated_at: new Date().toISOString(),
    quotes_generated: quotesGenerated,
    quotes_approved: quotesApproved,
    change_orders: changeOrders,
    questions_asked: questionsAsked,
    clashes_raised: clashes,
    subrental_alerts: subrentalAlerts,
    total_rm_quoted_sen: opts.totalQuotedSen,
    median_minutes_to_approval: median(opts.approvalMinutes),
    baseline_median_minutes: opts.baselineMedianMinutes,
    extraction_accuracy: fieldsMarked > 0 ? { fields_marked: fieldsMarked, correct: fieldsCorrect, pct_bps: Math.round((fieldsCorrect / fieldsMarked) * 10_000) } : null,
    daily,
    sandbox_runs_excluded: sandboxRuns,
    revoiced: { quotes: revoicedQuotes, changes: revoicedChanges },
  };
}

/** DB read: all events rows for the TSL workspace (read-only, public page). */
export async function listBuktiEvents(workspaceId: string): Promise<BuktiEventRow[]> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('events')
    .select('type, source, created_at, payload')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .limit(20_000);
  if (error) throw new Error(`listBuktiEvents failed: ${error.message}`);
  return (data ?? []) as BuktiEventRow[];
}

/** DB read: Σ total_sen of the latest approved version per job. */
export async function totalQuotedSen(workspaceId: string): Promise<number> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('jobs')
    .select('approved_version_id')
    .eq('workspace_id', workspaceId)
    .not('approved_version_id', 'is', null);
  if (error) throw new Error(`totalQuotedSen jobs failed: ${error.message}`);
  const ids = ((data ?? []) as { approved_version_id: string }[]).map((r) => r.approved_version_id!);
  if (ids.length === 0) return 0;
  const { data: versions, error: vErr } = await db
    .from('quote_versions')
    .select('total_sen')
    .in('id', ids);
  if (vErr) throw new Error(`totalQuotedSen versions failed: ${vErr.message}`);
  return ((versions ?? []) as { total_sen: number | string }[]).reduce((sum, v) => sum + Number(v.total_sen), 0);
}

/** DB read: minutes from first inbound message to v1 approval, per job. */
export async function approvalMinutes(workspaceId: string): Promise<number[]> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('approvals')
    .select('job_id, approved_at, quote_versions(version)')
    .eq('workspace_id', workspaceId);
  if (error) throw new Error(`approvalMinutes failed: ${error.message}`);
  const rows = (data ?? []) as unknown as {
    job_id: string;
    approved_at: string;
    quote_versions: { version: number }[] | { version: number } | null;
  }[];
  const v1Jobs = rows.filter((r) => {
    const v = Array.isArray(r.quote_versions) ? r.quote_versions[0]?.version : r.quote_versions?.version;
    return v === 1;
  });
  if (v1Jobs.length === 0) return [];
  const { data: messages, error: mErr } = await db
    .from('inbound_messages')
    .select('job_id, received_at')
    .eq('workspace_id', workspaceId)
    .in('job_id', v1Jobs.map((r) => r.job_id));
  if (mErr) throw new Error(`approvalMinutes messages failed: ${mErr.message}`);
  const firstMsg = new Map<string, number>();
  for (const m of (messages ?? []) as { job_id: string; received_at: string }[]) {
    const t = Date.parse(m.received_at);
    const prev = firstMsg.get(m.job_id);
    if (prev === undefined || t < prev) firstMsg.set(m.job_id, t);
  }
  return v1Jobs
    .map((r) => {
      const t0 = firstMsg.get(r.job_id);
      if (t0 === undefined) return null;
      return Math.max(0, Math.round((Date.parse(r.approved_at) - t0) / 60_000));
    })
    .filter((x): x is number => x !== null);
}

/** Full stats assembly (route calls this). Null when BUKTI_WORKSPACE_ID unset. */
export async function buktiStats(): Promise<BuktiStats | null> {
  const wsId = serverEnv().BUKTI_WORKSPACE_ID;
  if (!wsId) return null;
  const db = getAdminClient();
  const { data: ws } = await db.from('workspaces').select('created_at, config').eq('id', wsId).maybeSingle();
  const wsRow = ws as { created_at: string; config: Record<string, unknown> } | null;
  const [events, totalSen, minutes] = await Promise.all([
    listBuktiEvents(wsId),
    totalQuotedSen(wsId),
    approvalMinutes(wsId),
  ]);
  const baseline = (wsRow?.config as { baseline?: number | null } | null)?.baseline ?? null;
  return aggregateBukti(events, {
    since: wsRow?.created_at?.slice(0, 10) ?? '2026-12-05',
    totalQuotedSen: totalSen,
    approvalMinutes: minutes,
    baselineMedianMinutes: typeof baseline === 'number' ? baseline : null,
  });
}
