/**
 * scripts/smoke-loop.ts — run the real owner loop against the configured
 * database and AI provider, on a DEMO workspace only:
 * note (text or audio file) → question/answer → approve → change note → diff
 * → approve. Releases the bookings it creates so demo capacity is unchanged.
 *
 *   npx tsx --env-file=.env.local scripts/smoke-loop.ts --user <auth-user-id> [--audio note.wav]
 */

import { readFileSync } from 'node:fs';
import { getLLM } from '@/lib/ai/provider';
import { formatRM } from '@/lib/engine/money';
import { approveVersion } from '@/lib/pipeline/approve';
import { serviceDeps } from '@/lib/pipeline/deps';
import { answerQuestion, applyChange, startNote, type Outcome } from '@/lib/pipeline/service';
import { formatDiffMessage, formatDraftMessage } from '@/lib/telegram/format';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};

const NOTE =
  'Eh bro, dinner at MITEC on 14 December 2026, 1500 pax. Client wants big concert sound, 6 wireless handheld mics, 2 lapel, and one big LED screen behind the stage. How much?';
const CHANGE = 'Client wants to add 2 more wireless handheld mics, and add one rehearsal day.';

async function main(): Promise<void> {
  const userId = arg('user');
  if (!userId) throw new Error('--user <auth-user-id> is required');
  const slug = arg('workspace') ?? 'demo-av';
  const deps = serviceDeps();
  const { data: ws, error } = await deps.db.from('workspaces').select('id, is_demo').eq('slug', slug).maybeSingle();
  if (error || !ws) throw new Error(`workspace ${slug} not found: ${error?.message ?? ''}`);
  if (!(ws as { is_demo: boolean }).is_demo) throw new Error('smoke runs are allowed on demo workspaces only');
  const workspaceId = (ws as { id: string }).id;
  const actor = { userId, isTeam: true };
  const base = { workspaceId, actor, channel: 'web' as const };
  const jobs = new Set<string>();

  const settle = async (start: Outcome): Promise<Outcome> => {
    let o = start;
    while (o.kind === 'question') {
      jobs.add(o.jobId);
      console.log(`QUESTION: ${o.question.question} [${o.question.options.map((x) => x.label).join(' | ')}]`);
      const first = o.question.options.find((x) => x.id !== 'free')!;
      o = await answerQuestion(deps, { ...base, questionId: o.question.id, optionId: first.id });
    }
    if (o.kind !== 'draft') throw new Error(`expected a draft, got ${JSON.stringify(o)}`);
    jobs.add(o.jobId);
    return o;
  };
  const approve = async (versionId: string) => {
    const r = await approveVersion({ db: deps.db, llm: getLLM() }, { versionId, workspaceId, actor, channel: 'web' });
    if (!r.ok) throw new Error(`approve failed: ${r.code} ${r.message} ${r.unpriced?.join(',') ?? ''}`);
    console.log(`APPROVED v${r.version}${r.alreadyApproved ? ' (already)' : ''}: pdf ${r.pdfBytes?.length ?? 0} bytes · ${r.publicUrl}\nREPLY: ${r.replyDraft}\n`);
    return r;
  };

  try {
    const audio = arg('audio');
    const note = audio ? { audio: { bytes: new Uint8Array(readFileSync(audio)), mime: 'audio/wav' } } : { text: NOTE };
    const draft = await settle(await startNote(deps, { ...base, ...note, mode: 'new' }));
    if (draft.kind !== 'draft') return;
    console.log(formatDraftMessage(draft.spec, draft.result, draft.spec.client_label ?? 'Client', { version: draft.version }).text);
    if (!draft.result.can_approve) throw new Error('draft not approvable');
    await approve(draft.versionId);
    const again = await approve(draft.versionId);
    if (!again.alreadyApproved) throw new Error('second approve was not idempotent');

    const changed = await settle(await applyChange(deps, { ...base, jobId: draft.jobId, text: CHANGE }));
    if (changed.kind !== 'draft' || !changed.diff) throw new Error('change produced no diff');
    console.log(formatDiffMessage(changed.spec, changed.result, changed.diff, changed.changeSummary?.en ?? changed.diff.summary, { version: changed.version }).text);
    if (changed.result.can_approve) await approve(changed.versionId);

    const { count } = await deps.db.from('events').select('id', { count: 'exact', head: true }).eq('job_id', draft.jobId);
    const { data: alloc } = await deps.db.from('bookings').select('id, status, allocations(quantity, start_date)').eq('job_id', draft.jobId);
    console.log(`job ${draft.jobId}: ${count} events, bookings ${JSON.stringify(alloc)}`);
    console.log(`OK total ${formatRM(changed.result.totals.total_sen)}`);
  } finally {
    for (const id of jobs) await deps.db.from('bookings').update({ status: 'released' }).eq('job_id', id);
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
