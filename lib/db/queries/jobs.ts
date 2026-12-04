/**
 * lib/db/queries/jobs.ts — job listing/lookup queries (B36; TECH §2).
 * Secret-key admin client (RLS double-checked by assertMember in callers).
 *
 * Money rule reminder: money fields are always *_sen integers.
 */

import { getAdminClient } from '../admin';

export type JobRow = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  event_start: string | null;
  event_end: string | null;
  venue_label: string | null;
  current_version_id: string | null;
  approved_version_id: string | null;
  updated_at: string;
};

export async function listJobs(workspaceId: string, limit = 50): Promise<JobRow[]> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('jobs')
    .select('id, workspace_id, title, status, event_start, event_end, venue_label, current_version_id, approved_version_id, updated_at')
    .eq('workspace_id', workspaceId)
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`listJobs failed: ${error.message}`);
  return (data ?? []) as JobRow[];
}

export async function getJob(jobId: string): Promise<JobRow | null> {
  const db = getAdminClient();
  const { data, error } = await db
    .from('jobs')
    .select('id, workspace_id, title, status, event_start, event_end, venue_label, current_version_id, approved_version_id, updated_at')
    .eq('id', jobId)
    .maybeSingle();
  if (error) throw new Error(`getJob failed: ${error.message}`);
  return (data ?? null) as JobRow | null;
}
