/**
 * lib/db/queries/audit.ts — audit trail queries + event→node mapping
 * (TECH §8.5, B77). The mapper is pure and unit-tested; DB reads go
 * through the admin client after assertMember (route layer).
 *
 * Privacy: transcript bodies are NEVER included — the timeline shows
 * "transcript (redacted)" markers; the CSV export carries type/time/
 * source/job, never payloads.
 */

import { getAdminClient } from '../admin';
import type { AuditNode } from '@/components/console/AuditTimeline';
import type { Dict } from '@/lib/i18n';

export type AuditEventRow = {
  id: number;
  created_at: string;
  type: string;
  source: string;
  job_id: string | null;
  payload: Record<string, unknown>;
};

/** Map one events row → timeline node labels (strings injected). */
export function auditNodeFor(e: AuditEventRow, s: Dict['auditTimeline']): AuditNode | null {
  const version = typeof e.payload.version === 'number' ? e.payload.version : null;
  const base = { at: e.created_at, version, source: e.source };
  switch (e.type) {
    case 'input.received':
      return { ...base, kind: 'input_received', label: s.inputReceived };
    case 'asr.completed':
      return { ...base, kind: 'transcript', label: s.transcript };
    case 'quote.version_created':
      return { ...base, kind: 'version_created', label: s.versionCreated };
    case 'question.asked':
      return { ...base, kind: 'question_asked', label: s.questionAsked };
    case 'question.answered':
      return { ...base, kind: 'question_answered', label: s.questionAnswered };
    case 'approval.granted':
      return { ...base, kind: 'approval', label: s.approval };
    case 'pdf.generated':
      return { ...base, kind: 'pdf', label: s.pdf };
    case 'quote.viewed':
      return { ...base, kind: 'client_viewed', label: s.clientViewed };
    case 'quote.accepted':
      return { ...base, kind: 'client_accepted', label: s.clientAccepted };
    case 'payment.recorded':
      return {
        ...base,
        kind: 'payment',
        label: s.payment,
        ...(typeof e.payload.amount_sen === 'number' ? { amount_sen: e.payload.amount_sen } : {}),
      };
    default:
      // known-but-not-timeline events (extraction.*, ratecard.*, telegram.*)
      return null;
  }
}

/** Map a job's events → ordered timeline nodes (oldest first). */
export function jobAuditTimeline(events: AuditEventRow[], s: Dict['auditTimeline']): AuditNode[] {
  return events
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((e) => auditNodeFor(e, s))
    .filter((n): n is AuditNode => n !== null);
}

/** Mask an owner email: `a***@domain.com` (TECH §8.5). */
export function maskActor(email: string | null): string {
  if (!email) return '—';
  const [local, domain] = email.split('@');
  if (!local || !domain) return '—';
  return `${local.slice(0, 1)}***@${domain}`;
}

/** Source badge key for the audit table. */
export function sourceBadgeKey(source: string): 'real' | 'revoiced' | 'team_test' | 'sandbox' | 'seed' | 'other' {
  switch (source) {
    case 'real_user':
      return 'real';
    case 'real_revoiced':
      return 'revoiced';
    case 'team_test':
      return 'team_test';
    case 'judge_sandbox':
      return 'sandbox';
    case 'seed':
      return 'seed';
    default:
      return 'other';
  }
}

/** CSV export rows — type/time/source/job only; NO payload bodies (privacy). */
export function auditCsv(events: AuditEventRow[]): string {
  const header = 'time_myt,type,source,job_id';
  const lines = events.map((e) => {
    const time = new Date(e.created_at).toISOString();
    const job = e.job_id ?? '';
    return [time, e.type, e.source, job].map((v) => `"${String(v).replaceAll('"', '""')}"`).join(',');
  });
  return [header, ...lines].join('\n');
}

/** DB read: workspace events with filters (job, type, source, date range). */
export async function listWorkspaceEvents(
  workspaceId: string,
  filters: { jobId?: string; type?: string; source?: string; from?: string; to?: string },
  limit = 500,
): Promise<AuditEventRow[]> {
  const db = getAdminClient();
  let q = db
    .from('events')
    .select('id, created_at, type, source, job_id, payload')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (filters.jobId) q = q.eq('job_id', filters.jobId);
  if (filters.type) q = q.eq('type', filters.type);
  if (filters.source) q = q.eq('source', filters.source);
  if (filters.from) q = q.gte('created_at', filters.from);
  if (filters.to) q = q.lte('created_at', `${filters.to}T23:59:59.999Z`);
  const { data, error } = await q;
  if (error) throw new Error(`listWorkspaceEvents failed: ${error.message}`);
  return (data ?? []) as AuditEventRow[];
}

/** DB read: one job's events (job Audit tab). */
export async function listJobEvents(jobId: string): Promise<AuditEventRow[]> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('events')
    .select('id, created_at, type, source, job_id, payload')
    .eq('job_id', jobId)
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) throw new Error(`listJobEvents failed: ${error.message}`);
  return (data ?? []) as AuditEventRow[];
}
