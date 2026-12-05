/**
 * lib/pipeline/emitter.ts — PipelineEvent contract + emitters (TECH §9.2).
 *
 * Two emitters share this contract:
 *  - inMemoryEmitter (tests, sandbox): collects events in an array;
 *  - DB-backed emitter (owner runs): persists to pipeline_run_events.
 * SSE encoding lives in lib/sse.ts.
 *
 * Money rule reminder: events carry engine output (totals *_sen); this
 * module never computes money.
 */

import type { QuoteLine, UnpricedLine, QuoteTotals, MarginReport, CapacityReport } from '@/lib/engine/types';
import type { QuoteDiff } from '@/lib/engine/diff';
import type { ChangeOp } from '@/lib/domain/ops';

export type QuestionDTO = {
  id: string;
  code: string;
  question: string;
  options: { id: string; label: string }[];
  line_id?: string;
};

export type PipelineEvent =
  | { type: 'run.started'; at: string; run_id: string; kind: 'new_job' | 'change' | 'auto'; company?: string }
  | { type: 'audio.received'; at: string; duration_s: number; peaks: number[] }
  | { type: 'asr.done'; at: string; text: string; language: 'ms' | 'en' | 'mixed'; spans: { start: number; end: number; lang: 'ms' | 'en' }[]; ms: number }
  | { type: 'extract.chip'; at: string; field: 'show_dates' | 'venue' | 'pax' | 'line' | 'rehearsal' | 'hours'; label: string; line_id?: string; confidence: number; low: boolean }
  | { type: 'resolve.line'; at: string; line_id: string; free_text: string; item_code: string | null; item_name: string | null; tier_label: string | null; confidence: number }
  | { type: 'ops'; at: string; ops: ChangeOp[]; rejected: { op: ChangeOp; reason: string }[]; summary: string }
  | { type: 'price.line'; at: string; line: QuoteLine }
  | { type: 'price.unpriced'; at: string; line: UnpricedLine }
  | { type: 'price.totals'; at: string; totals: QuoteTotals; margin: MarginReport | null }
  | { type: 'capacity.result'; at: string; report: CapacityReport }
  | { type: 'question'; at: string; question: QuestionDTO }
  | { type: 'diff'; at: string; diff: QuoteDiff; from_version: number; to_version: number }
  | { type: 'draft.ready'; at: string; quote_version_id?: string; version: number; can_approve: boolean }
  | { type: 'state'; at: string; state_token: string }
  | { type: 'run.error'; at: string; code: string; message: string; message_ms: string; retryable: boolean }
  | { type: 'run.done'; at: string; timings_ms: Record<string, number>; job_id?: string };

export type Emit = (event: PipelineEvent) => void | Promise<void>;

/** In-memory emitter for tests / sandbox / replay. */
export function inMemoryEmitter(): { emit: Emit; events: PipelineEvent[] } {
  const events: PipelineEvent[] = [];
  return { emit: (e) => { events.push(e); }, events };
}

/** Timestamp helper (single source for `at` fields). */
export const nowIso = (): string => new Date().toISOString();

/** Expected event ORDER for a new-job run (TECH §9.2). */
const NEW_JOB_ORDER = [
  'run.started', 'audio.received', 'asr.done', 'extract.chip', 'resolve.line',
  'price.line', 'price.unpriced', 'price.totals', 'capacity.result',
  'question', 'draft.ready', 'run.done', 'run.error',
] as const;

type EventType = PipelineEvent['type'];

/** Rank an event type for order validation; alternatives share a rank. */
function rankOf(type: EventType): number {
  const idx = NEW_JOB_ORDER.indexOf(type as (typeof NEW_JOB_ORDER)[number]);
  if (idx === -1) return -1; // ops/diff/state: change/sandbox runs — ignore
  if (type === 'question' || type === 'draft.ready' || type === 'run.error') {
    return 9; // alternatives at the same stage
  }
  return idx;
}

/** Validate the relative order of an event stream per §9.2. */
export function orderOk(events: PipelineEvent[]): boolean {
  let lastRank = -1;
  for (const e of events) {
    const rank = rankOf(e.type);
    if (rank === -1) continue;
    if (rank < lastRank) return false;
    lastRank = rank;
  }
  return true;
}
