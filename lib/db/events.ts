/**
 * lib/db/events.ts — the single writer for the append-only `events` log.
 * job_id / quote_version_id go in their COLUMNS (the audit trail filters on
 * them) and are mirrored in payload for the stats reducer.
 *
 * Logging never breaks the caller: failures are reported to the console.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { EventSource } from './source-tag';

export type LogEventInput = {
  workspaceId: string;
  type: string;
  source: EventSource;
  actorId?: string | null;
  jobId?: string | null;
  versionId?: string | null;
  runId?: string | null;
  payload?: Record<string, unknown>;
};

export async function logEvent(db: SupabaseClient, e: LogEventInput): Promise<void> {
  const { error } = await db.from('events').insert({
    workspace_id: e.workspaceId,
    type: e.type,
    source: e.source,
    actor_type: e.actorId ? 'user' : 'system',
    actor_id: e.actorId ?? null,
    job_id: e.jobId ?? null,
    quote_version_id: e.versionId ?? null,
    run_id: e.runId ?? null,
    payload: {
      ...(e.jobId ? { job_id: e.jobId } : {}),
      ...(e.versionId ? { quote_version_id: e.versionId } : {}),
      ...(e.payload ?? {}),
    },
  });
  if (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'event_insert_failed', type: e.type, detail: error.message }));
  }
}
