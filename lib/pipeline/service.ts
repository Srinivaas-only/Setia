/**
 * lib/pipeline/service.ts — the owner's real loop, shared by Telegram and the
 * web console: note → job → quote version or one question; answer → re-price;
 * change note → new version + before/after diff.
 *
 * Every write is checked: a failed insert throws instead of leaving a half
 * saved job. Money rule: only the engine computes.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AIProvider } from '@/lib/ai/provider';
import { prematch } from '@/lib/ai/catalogue';
import { extractChange } from '@/lib/ai/change';
import { loadWorkspace, type WorkspaceData } from '@/lib/db/load-workspace';
import { logEvent } from '@/lib/db/events';
import { eventSource, type EventSource } from '@/lib/db/source-tag';
import { findAmbiguities, type Ambiguity } from '@/lib/engine/ambiguities';
import { applyOps } from '@/lib/engine/apply-ops';
import { checkCapacity } from '@/lib/engine/capacity';
import { diffQuotes, type QuoteDiff } from '@/lib/engine/diff';
import { priceQuote } from '@/lib/engine/pricing';
import type { QuoteResult } from '@/lib/engine/types';
import { ENGINE_VERSION } from '@/lib/engine/version';
import { JobSpec as JobSpecSchema, type JobSpec, type Prematch } from '@/lib/domain/jobspec';
import type { ChangeOp } from '@/lib/domain/ops';
import { VerticalConfig } from '@/lib/domain/vertical-config';
import { redact } from '@/lib/privacy/redact';
import { applyFreeTextAnswer, applyOptionAnswer, type OpenQuestion } from './answer';
import type { Emit } from './emitter';
import { parseDay, todayIn } from './reports';
import { questionText, tidyAfterOps, tidyOps, tidySpec, type KnownVenue } from './tidy';
import { asrStage, extractStage, streamReceipt, type WorkspaceContext } from './stages';

export type Actor = { userId: string; isTeam: boolean };
export type Channel = 'telegram' | 'web';

export type ServiceDeps = {
  db: SupabaseClient;
  asr: AIProvider;
  llm: AIProvider;
  emit?: Emit;
};

export type NoteInput = { text?: string; audio?: { bytes: Uint8Array; mime: string } };

export type CommonInput = {
  workspaceId: string;
  actor: Actor;
  channel: Channel;
  receivedAt?: Date;
  inboundId?: string | null;
  runId?: string | null;
  revoiced?: boolean;
};

export type QuestionOut = { id: string; question: string; options: { id: string; label: string }[] };

export type DraftOutcome = {
  kind: 'draft';
  jobId: string;
  versionId: string;
  version: number;
  spec: JobSpec;
  result: QuoteResult;
  diff: QuoteDiff | null;
  changeSummary: { en: string; ms: string } | null;
  notApplied: string[];
};

export type Outcome =
  | DraftOutcome
  | { kind: 'question'; jobId: string; title: string; question: QuestionOut }
  | { kind: 'ask_target'; runId: string; candidates: { id: string; title: string }[] }
  | { kind: 'no_rate_card' }
  | { kind: 'failed'; message: string; message_ms: string };

const FREE_OPTION = { id: 'free', label: 'Taip jawapan / Type answer', ops: [] as ChangeOp[] };
const SKIP_OPTION = { id: 'skip', label: 'Langkau / Skip', ops: [] as ChangeOp[] };

const fail = (message: string, message_ms: string): Outcome => ({ kind: 'failed', message, message_ms });

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} failed: ${res.error.message}`);
  return res.data;
}

/** Date + weekday of a message in the business timezone. */
export function messageDay(at: Date, timeZone = 'Asia/Kuala_Lumpur'): { date: string; weekday: string } {
  return {
    date: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at),
    weekday: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(at),
  };
}

// ---------------------------------------------------------------------------
// Loading

export type Loaded = {
  data: WorkspaceData;
  ctx: WorkspaceContext;
  isDemo: boolean;
  timeZone: string;
  source: EventSource;
};

export async function loadContext(
  db: SupabaseClient,
  workspaceId: string,
  actor: Actor,
  opts: { excludeJobId?: string; revoiced?: boolean } = {},
): Promise<Loaded> {
  const ws = check(
    await db.from('workspaces').select('slug, is_demo, timezone').eq('id', workspaceId).maybeSingle(),
    'workspace load',
  ) as { slug: string; is_demo: boolean; timezone: string | null } | null;
  if (!ws) throw new Error('workspace not found');
  const data = await loadWorkspace(ws.slug, db, opts.excludeJobId ? { excludeJobId: opts.excludeJobId } : undefined);
  if (!data) throw new Error('workspace data missing');
  const config = (data.workspace.config ?? {}) as { vertical_label?: string; extraction_hints?: string[] };
  const isDemo = Boolean(ws.is_demo);
  return {
    data,
    isDemo,
    timeZone: ws.timezone ?? 'Asia/Kuala_Lumpur',
    source: eventSource({ isSandbox: false, isDemoWorkspace: isDemo, actorIsTeam: actor.isTeam, revoiced: Boolean(opts.revoiced) }),
    ctx: {
      workspace_name: data.workspace.name,
      vertical_label: config.vertical_label ?? '',
      is_demo: isDemo,
      config: data.workspace.config ?? {},
      extraction_hints: config.extraction_hints ?? [],
      catalogue: data.catalogue,
      rules: data.rules,
      inventory: data.inventory,
      allocations: data.allocations,
    },
  };
}

const hasRateCard = (l: Loaded): boolean => l.data.rateCardId !== null && Object.keys(l.ctx.catalogue.items).length > 0;

export async function paymentsFor(db: SupabaseClient, jobId: string): Promise<number[]> {
  const rows = check(await db.from('payments').select('amount_sen').eq('job_id', jobId), 'payments load');
  return ((rows ?? []) as { amount_sen: number }[]).map((p) => Number(p.amount_sen));
}

/** Price + capacity; the capacity report is stored inside the snapshot. */
export function priceSpec(spec: JobSpec, ctx: WorkspaceContext, payments_sen: number[]): QuoteResult {
  const priced = priceQuote({ spec, catalogue: ctx.catalogue, rules: ctx.rules, payments_sen });
  const capacity = checkCapacity({
    result: priced,
    catalogue: ctx.catalogue,
    inventory: ctx.inventory,
    allocations: ctx.allocations,
  });
  return { ...priced, capacity };
}

async function emitPriced(result: QuoteResult, ctx: WorkspaceContext, emit: Emit | undefined): Promise<void> {
  if (!emit) return;
  streamReceipt(result, ctx, emit);
  if (result.capacity) await emit({ type: 'capacity.result', at: new Date().toISOString(), report: result.capacity });
}

/** Voice/text → redacted transcript. Audio is never persisted. */
async function transcribe(deps: ServiceDeps, note: NoteInput): Promise<string> {
  const out = await asrStage(
    {
      kind: note.audio ? 'voice' : 'text',
      ...(note.audio ? { audio: note.audio.bytes, audio_mime: note.audio.mime } : { text: note.text ?? '' }),
      channel: '',
      message_date: '',
      message_weekday: '',
      client_label: null,
    },
    deps.asr,
    deps.emit ?? (() => {}),
    () => {},
  );
  return out.transcript;
}

async function saveInbound(db: SupabaseClient, input: CommonInput, patch: Record<string, unknown>): Promise<void> {
  if (!input.inboundId) return;
  check(await db.from('inbound_messages').update(patch).eq('id', input.inboundId), 'inbound update');
}

// ---------------------------------------------------------------------------
// Questions

function phraseQuestion(spec: JobSpec, amb: Ambiguity): { prompt: string; options: { id: string; label: string; ops: ChangeOp[] }[] } {
  const options = amb.candidate_options.slice(0, 4).map((o) => ({ id: o.id, label: o.label, ops: o.ops }));
  // the table requires 2–4 options; free-text questions get type/skip buttons
  if (options.length < 2) options.push(FREE_OPTION);
  if (options.length < 2) options.push(SKIP_OPTION);
  return { prompt: questionText(amb, spec), options };
}

async function saveQuestion(
  deps: ServiceDeps,
  loaded: Loaded,
  input: CommonInput,
  jobId: string,
  spec: JobSpec,
  amb: Ambiguity,
  changeRequestId: string | null,
): Promise<QuestionOut> {
  const q = phraseQuestion(spec, amb);
  const row = check(
    await deps.db
      .from('questions')
      .insert({
        workspace_id: input.workspaceId,
        job_id: jobId,
        run_id: input.runId ?? null,
        change_request_id: changeRequestId,
        ambiguity_code: amb.code,
        field_path: amb.field_path,
        prompt: q.prompt,
        options: q.options,
        status: 'open',
      })
      .select('id')
      .single(),
    'question insert',
  ) as { id: string };
  // a change that is still being clarified must not overwrite the agreed spec's version
  check(await deps.db.from('jobs').update({ spec, status: 'needs_answer' }).eq('id', jobId), 'job update');
  await logEvent(deps.db, {
    workspaceId: input.workspaceId,
    type: 'question.asked',
    source: loaded.source,
    actorId: input.actor.userId,
    jobId,
    runId: input.runId ?? null,
    payload: { code: amb.code },
  });
  const out = { id: row.id, question: q.prompt, options: q.options.map((o) => ({ id: o.id, label: o.label })) };
  await deps.emit?.({ type: 'question', at: new Date().toISOString(), question: { ...out, code: amb.code } });
  return out;
}

function blockingAmbiguity(
  spec: JobSpec,
  ctx: WorkspaceContext,
  prematches: Prematch[],
  asked: { code: string; field_path: string }[],
): Ambiguity | null {
  const cfg = VerticalConfig.parse(ctx.config);
  if (asked.length >= (cfg.thresholds.max_questions_per_run ?? 3)) return null;
  const seen = new Set(asked.map((a) => `${a.code}|${a.field_path}`));
  return (
    findAmbiguities(spec, ctx.catalogue, cfg, prematches).find(
      (a) => a.blocking && !seen.has(`${a.code}|${a.field_path}`),
    ) ?? null
  );
}

async function askedFor(db: SupabaseClient, jobId: string): Promise<{ code: string; field_path: string }[]> {
  const rows = check(await db.from('questions').select('ambiguity_code, field_path').eq('job_id', jobId), 'questions load');
  return ((rows ?? []) as { ambiguity_code: string; field_path: string }[]).map((a) => ({ code: a.ambiguity_code, field_path: a.field_path }));
}

// ---------------------------------------------------------------------------
// Versions

async function createVersion(
  deps: ServiceDeps,
  loaded: Loaded,
  input: CommonInput,
  args: { jobId: string; spec: JobSpec; result: QuoteResult; parentId: string | null; changeRequestId: string | null },
): Promise<{ id: string; version: number }> {
  const { jobId, spec, result } = args;
  const raw = check(
    await deps.db.rpc('create_quote_version', {
      p_job: jobId,
      p_parent: args.parentId,
      p_spec: spec,
      p_snapshot: result,
      p_rate_card: loaded.data.rateCardId,
      p_engine: ENGINE_VERSION,
      p_inbound: input.inboundId ?? null,
      p_change: args.changeRequestId,
      p_source: loaded.source,
      p_user: input.actor.userId,
    }),
    'create_quote_version',
  ) as unknown;
  const row = (Array.isArray(raw) ? raw[0] : raw) as { id: string; version: number } | null;
  if (!row?.id) throw new Error('create_quote_version returned no row');
  check(
    await deps.db
      .from('jobs')
      .update({
        title: spec.title || 'New enquiry',
        event_start: spec.show_dates[0] ?? null,
        event_end: spec.show_dates[spec.show_dates.length - 1] ?? null,
        venue_label: spec.venue?.label ?? null,
      })
      .eq('id', jobId),
    'job update',
  );
  const base = { workspaceId: input.workspaceId, source: loaded.source, actorId: input.actor.userId, jobId, versionId: row.id, runId: input.runId ?? null };
  await logEvent(deps.db, { ...base, type: 'quote.version_created', payload: { version: row.version, total_sen: result.totals.total_sen } });
  if (result.capacity?.has_clash) await logEvent(deps.db, { ...base, type: 'capacity.clash_detected', payload: { version: row.version } });
  await deps.emit?.({ type: 'draft.ready', at: new Date().toISOString(), quote_version_id: row.id, version: row.version, can_approve: result.can_approve });
  return { id: row.id, version: row.version };
}

export type JobRecord = {
  id: string;
  workspace_id: string;
  title: string;
  spec: JobSpec;
  current_version_id: string | null;
  approved_version_id: string | null;
};

export async function loadJob(db: SupabaseClient, jobId: string, workspaceId: string): Promise<JobRecord | null> {
  const row = check(
    await db
      .from('jobs')
      .select('id, workspace_id, title, spec, current_version_id, approved_version_id')
      .eq('id', jobId)
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
    'job load',
  );
  return (row as JobRecord | null) ?? null;
}

/** Diff baseline: what the client last agreed to, else the previous draft. */
async function baselineFor(db: SupabaseClient, job: JobRecord): Promise<QuoteResult | null> {
  const id = job.approved_version_id ?? job.current_version_id;
  if (!id) return null;
  const row = check(await db.from('quote_versions').select('snapshot').eq('id', id).maybeSingle(), 'version load');
  return (row as { snapshot: QuoteResult } | null)?.snapshot ?? null;
}

// ---------------------------------------------------------------------------
// New enquiry (and auto routing)

export async function startNote(
  deps: ServiceDeps,
  input: CommonInput & NoteInput & { mode: 'new' | 'auto' },
): Promise<Outcome> {
  const loaded = await loadContext(deps.db, input.workspaceId, input.actor, { revoiced: Boolean(input.revoiced) });
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };

  const transcript = await transcribe(deps, input);
  if (!transcript.trim()) return fail("I couldn't hear anything in that note. Please resend or type it.", 'Saya tak dapat dengar nota itu. Sila hantar semula atau taip.');
  await saveInbound(deps.db, input, { transcript_redacted: transcript, ...(input.audio ? { audio_deleted_at: new Date().toISOString() } : {}) });

  return extractAndCreate(deps, loaded, input, transcript, input.mode);
}

/** Continue from an already-transcribed note (used after "which job?"). */
export async function startFromTranscript(deps: ServiceDeps, input: CommonInput, transcript: string): Promise<Outcome> {
  const loaded = await loadContext(deps.db, input.workspaceId, input.actor);
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };
  return extractAndCreate(deps, loaded, input, transcript, 'new');
}

async function extractAndCreate(
  deps: ServiceDeps,
  loaded: Loaded,
  input: CommonInput,
  transcript: string,
  mode: 'new' | 'auto',
): Promise<Outcome> {
  const day = messageDay(input.receivedAt ?? new Date(), loaded.timeZone);
  const { result: extracted, prematches } = await extractStage(
    transcript,
    loaded.ctx,
    { kind: 'text', channel: input.channel, message_date: day.date, message_weekday: day.weekday, client_label: null },
    deps.llm,
    deps.emit ?? (() => {}),
  );
  if (!extracted.ok) {
    console.error(JSON.stringify({ level: 'error', msg: 'extraction_failed', detail: extracted.detail.slice(0, 300) }));
    return fail("Couldn't understand this note — type a short summary?", 'Tak dapat faham nota ini — boleh taip ringkas?');
  }

  if (mode === 'auto' && extracted.intent === 'change_request') {
    const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
    const open = (check(
      await deps.db
        .from('jobs')
        .select('id, title')
        .eq('workspace_id', input.workspaceId)
        .gte('updated_at', since)
        .in('status', ['draft_ready', 'approved', 'sent', 'accepted'])
        .order('updated_at', { ascending: false })
        .limit(3),
      'open jobs load',
    ) ?? []) as { id: string; title: string }[];
    if (open.length > 0) {
      // never guess which job a change belongs to
      const run = check(
        await deps.db
          .from('pipeline_runs')
          .insert({
            workspace_id: input.workspaceId,
            inbound_message_id: input.inboundId ?? null,
            kind: 'change',
            status: 'done',
            result: { candidates: open.map((j) => j.id) },
          })
          .select('id')
          .single(),
        'run insert',
      ) as { id: string };
      return { kind: 'ask_target', runId: run.id, candidates: open };
    }
  }

  const venues = ((loaded.ctx.config as { venues?: KnownVenue[] }).venues ?? []);
  let spec = tidySpec(extracted.spec, loaded.ctx.catalogue, transcript, day.date, venues);
  let clientId: string | null = null;
  const label = await deps.db.rpc('next_client_label', { ws: input.workspaceId });
  if (!label.error && typeof label.data === 'string') {
    const client = await deps.db.from('clients').insert({ workspace_id: input.workspaceId, label: label.data }).select('id').single();
    if (!client.error) {
      clientId = (client.data as { id: string }).id;
      spec = { ...spec, client_label: label.data };
    }
  }

  const job = check(
    await deps.db
      .from('jobs')
      .insert({
        workspace_id: input.workspaceId,
        client_id: clientId,
        title: spec.title || 'New enquiry',
        status: 'new',
        spec,
        event_start: spec.show_dates[0] ?? null,
        event_end: spec.show_dates[spec.show_dates.length - 1] ?? null,
        venue_label: spec.venue?.label ?? null,
        source: loaded.source,
        created_by: input.actor.userId,
      })
      .select('id')
      .single(),
    'job insert',
  ) as { id: string };

  await saveInbound(deps.db, input, { job_id: job.id, language: spec.language });
  if (input.runId) check(await deps.db.from('pipeline_runs').update({ job_id: job.id }).eq('id', input.runId), 'run update');
  await logEvent(deps.db, { workspaceId: input.workspaceId, type: 'input.received', source: loaded.source, actorId: input.actor.userId, jobId: job.id, runId: input.runId ?? null, payload: { channel: input.channel } });

  const priced = priceSpec(spec, loaded.ctx, []);
  await emitPriced(priced, loaded.ctx, deps.emit);

  const amb = blockingAmbiguity(spec, loaded.ctx, prematches, []);
  if (amb) {
    const question = await saveQuestion(deps, loaded, input, job.id, spec, amb, null);
    return { kind: 'question', jobId: job.id, title: spec.title, question };
  }

  const v = await createVersion(deps, loaded, input, { jobId: job.id, spec, result: priced, parentId: null, changeRequestId: null });
  return { kind: 'draft', jobId: job.id, versionId: v.id, version: v.version, spec, result: priced, diff: null, changeSummary: null, notApplied: [] };
}

// ---------------------------------------------------------------------------
// Answers

export async function answerQuestion(
  deps: ServiceDeps,
  input: CommonInput & { questionId: string; optionId?: string; freeText?: string },
): Promise<Outcome> {
  const q = check(
    await deps.db.from('questions').select('*').eq('id', input.questionId).eq('workspace_id', input.workspaceId).maybeSingle(),
    'question load',
  ) as { id: string; job_id: string; prompt: string; field_path: string; options: OpenQuestion['options']; ambiguity_code: string; status: string; change_request_id: string | null } | null;
  if (!q) return fail('Question not found.', 'Soalan tidak dijumpai.');
  if (q.status !== 'open') return fail('That question was already answered.', 'Soalan itu sudah dijawab.');
  if (input.optionId === 'free') return fail('Reply to this chat with your answer.', 'Balas chat ini dengan jawapan anda.');

  const job = await loadJob(deps.db, q.job_id, input.workspaceId);
  if (!job) return fail('Job not found.', 'Kerja tidak dijumpai.');
  const loaded = await loadContext(deps.db, input.workspaceId, input.actor, { excludeJobId: job.id });
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };

  const spec = JobSpecSchema.parse(job.spec);
  const open: OpenQuestion = { id: q.id, code: q.ambiguity_code, question: q.prompt, options: q.options, field_path: q.field_path };
  let next: JobSpec | null = null;
  if (input.optionId === 'skip') next = spec;
  else if (input.optionId !== undefined) next = applyOptionAnswer(spec, open, input.optionId, loaded.ctx.catalogue, loaded.ctx.rules);
  else if (input.freeText && q.ambiguity_code === 'MISSING_SHOW_DATES' && parseDay(input.freeText, todayIn(loaded.timeZone))) {
    next = { ...spec, show_dates: [parseDay(input.freeText, todayIn(loaded.timeZone))!] };
  } else if (input.freeText) {
    next = await applyFreeTextAnswer(spec, open, redact(input.freeText), loaded.ctx, deps.llm);
    if (next && JSON.stringify(next) === JSON.stringify(spec)) next = null;
  }
  if (!next) return fail("I couldn't apply that answer — try again.", 'Jawapan tak dapat diproses — cuba lagi.');

  check(
    await deps.db
      .from('questions')
      .update({
        status: 'answered',
        answered_at: new Date().toISOString(),
        answered_by: input.actor.userId,
        answered_via: input.channel,
        answer: input.optionId !== undefined ? { option_id: input.optionId } : { free_text: redact(input.freeText ?? '') },
      })
      .eq('id', q.id),
    'question update',
  );
  await logEvent(deps.db, { workspaceId: input.workspaceId, type: 'question.answered', source: loaded.source, actorId: input.actor.userId, jobId: job.id, payload: { question_id: q.id } });

  const priced = priceSpec(next, loaded.ctx, await paymentsFor(deps.db, job.id));
  await emitPriced(priced, loaded.ctx, deps.emit);
  const amb = blockingAmbiguity(next, loaded.ctx, [], await askedFor(deps.db, job.id));
  if (amb) {
    const question = await saveQuestion(deps, loaded, input, job.id, next, amb, q.change_request_id);
    return { kind: 'question', jobId: job.id, title: next.title, question };
  }

  const baseline = await baselineFor(deps.db, job);
  const diff = baseline ? diffQuotes(baseline, priced) : null;
  const v = await createVersion(deps, loaded, input, { jobId: job.id, spec: next, result: priced, parentId: job.current_version_id, changeRequestId: q.change_request_id });
  let changeSummary: { en: string; ms: string } | null = null;
  if (q.change_request_id) {
    const cr = check(await deps.db.from('change_requests').select('summary').eq('id', q.change_request_id).maybeSingle(), 'change load') as { summary: string | null } | null;
    if (cr?.summary) changeSummary = { en: cr.summary, ms: cr.summary };
    check(await deps.db.from('change_requests').update({ status: 'applied', result_version_id: v.id }).eq('id', q.change_request_id), 'change update');
    await logEvent(deps.db, { workspaceId: input.workspaceId, type: 'change.applied', source: loaded.source, actorId: input.actor.userId, jobId: job.id, versionId: v.id, payload: { version: v.version } });
  }
  return { kind: 'draft', jobId: job.id, versionId: v.id, version: v.version, spec: next, result: priced, diff, changeSummary, notApplied: [] };
}

// ---------------------------------------------------------------------------
// Change notes

export async function applyChange(
  deps: ServiceDeps,
  input: CommonInput & NoteInput & { jobId: string; transcript?: string },
): Promise<Outcome> {
  const job = await loadJob(deps.db, input.jobId, input.workspaceId);
  if (!job) return fail('Job not found.', 'Kerja tidak dijumpai.');
  const openQ = check(
    await deps.db.from('questions').select('id').eq('job_id', job.id).eq('status', 'open').maybeSingle(),
    'question load',
  );
  if (openQ) return fail('Answer the open question first.', 'Jawab soalan terbuka dahulu.');
  if (!job.current_version_id) return fail('This job has no quote yet.', 'Kerja ini belum ada sebut harga.');

  const loaded = await loadContext(deps.db, input.workspaceId, input.actor, { excludeJobId: job.id, revoiced: Boolean(input.revoiced) });
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };

  const transcript = input.transcript ?? (await transcribe(deps, input));
  if (!transcript.trim()) return fail("I couldn't hear anything in that note.", 'Saya tak dapat dengar nota itu.');
  await saveInbound(deps.db, input, { job_id: job.id, transcript_redacted: transcript, ...(input.audio ? { audio_deleted_at: new Date().toISOString() } : {}) });
  if (input.runId) check(await deps.db.from('pipeline_runs').update({ job_id: job.id }).eq('id', input.runId), 'run update');

  const spec = JobSpecSchema.parse(job.spec);
  const day = messageDay(input.receivedAt ?? new Date(), loaded.timeZone);
  const change = await extractChange(
    transcript,
    {
      workspace_name: loaded.ctx.workspace_name,
      vertical_label: loaded.ctx.vertical_label,
      catalogue: loaded.ctx.catalogue,
      job: spec,
      message_date: day.date,
      message_weekday: day.weekday,
    },
    deps.llm,
  );
  if (!change.ok) {
    console.error(JSON.stringify({ level: 'error', msg: 'change_failed', detail: change.detail.slice(0, 300) }));
    return fail("Couldn't work out the change — type it in one line?", 'Tak dapat faham perubahan — boleh taip dalam satu baris?');
  }
  const ops = tidyOps(change.ops, spec, loaded.ctx.catalogue);
  const applied = applyOps(spec, ops, loaded.ctx.catalogue, loaded.ctx.rules);
  const next = tidyAfterOps(applied.spec, loaded.ctx.catalogue);
  const rejected = applied.rejected;
  const notApplied = [
    ...rejected.map((r) => r.op.evidence || r.reason),
    ...change.held.map((h) => (h as { evidence?: string }).evidence ?? '').filter(Boolean),
  ];
  if (ops.length === rejected.length) {
    const unclear = notApplied.length ? ` (unclear: ${notApplied.join('; ')})` : '';
    return fail(`I didn't change anything${unclear}. Say it more specifically?`, 'Tiada perubahan dibuat. Boleh nyatakan dengan lebih jelas?');
  }
  await deps.emit?.({ type: 'ops', at: new Date().toISOString(), ops, rejected, summary: change.summary_en });

  const cr = check(
    await deps.db
      .from('change_requests')
      .insert({
        workspace_id: input.workspaceId,
        job_id: job.id,
        inbound_message_id: input.inboundId ?? null,
        base_version_id: job.current_version_id,
        ops,
        summary: change.summary_en,
        status: 'pending',
      })
      .select('id')
      .single(),
    'change insert',
  ) as { id: string };

  const priced = priceSpec(next, loaded.ctx, await paymentsFor(deps.db, job.id));
  await emitPriced(priced, loaded.ctx, deps.emit);

  // only ask about gaps the change itself introduced
  const cfg = VerticalConfig.parse(loaded.ctx.config);
  const hints = prematch(transcript, loaded.ctx.catalogue, loaded.ctx.extraction_hints);
  const existing = findAmbiguities(spec, loaded.ctx.catalogue, cfg, hints).map((a) => ({ code: a.code, field_path: a.field_path }));
  const asked = await askedFor(deps.db, job.id);
  const seen = new Set([...existing, ...asked].map((a) => `${a.code}|${a.field_path}`));
  const amb = findAmbiguities(next, loaded.ctx.catalogue, cfg, []).find((a) => a.blocking && !seen.has(`${a.code}|${a.field_path}`));
  if (amb) {
    check(await deps.db.from('change_requests').update({ status: 'needs_answer' }).eq('id', cr.id), 'change update');
    const question = await saveQuestion(deps, loaded, input, job.id, next, amb, cr.id);
    return { kind: 'question', jobId: job.id, title: next.title, question };
  }

  const baseline = await baselineFor(deps.db, job);
  const diff = baseline ? diffQuotes(baseline, priced) : null;
  const v = await createVersion(deps, loaded, input, { jobId: job.id, spec: next, result: priced, parentId: job.current_version_id, changeRequestId: cr.id });
  check(await deps.db.from('change_requests').update({ status: 'applied', result_version_id: v.id }).eq('id', cr.id), 'change update');
  await logEvent(deps.db, { workspaceId: input.workspaceId, type: 'change.applied', source: loaded.source, actorId: input.actor.userId, jobId: job.id, versionId: v.id, runId: input.runId ?? null, payload: { version: v.version } });
  if (diff) await deps.emit?.({ type: 'diff', at: new Date().toISOString(), diff, from_version: v.version - 1, to_version: v.version });

  return {
    kind: 'draft',
    jobId: job.id,
    versionId: v.id,
    version: v.version,
    spec: next,
    result: priced,
    diff,
    changeSummary: { en: change.summary_en, ms: change.summary_ms },
    notApplied,
  };
}

// ---------------------------------------------------------------------------
// Manual console edits

export async function applyManualOps(
  deps: ServiceDeps,
  input: CommonInput & { jobId: string; ops: ChangeOp[] },
): Promise<Outcome & { rejected?: { op: ChangeOp; reason: string }[] }> {
  const job = await loadJob(deps.db, input.jobId, input.workspaceId);
  if (!job) return fail('Job not found.', 'Kerja tidak dijumpai.');
  const loaded = await loadContext(deps.db, input.workspaceId, input.actor, { excludeJobId: job.id });
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };
  const { spec: next, rejected } = applyOps(JobSpecSchema.parse(job.spec), input.ops, loaded.ctx.catalogue, loaded.ctx.rules);
  const priced = priceSpec(next, loaded.ctx, await paymentsFor(deps.db, job.id));
  const baseline = await baselineFor(deps.db, job);
  const v = await createVersion(deps, loaded, input, { jobId: job.id, spec: next, result: priced, parentId: job.current_version_id, changeRequestId: null });
  return {
    kind: 'draft',
    jobId: job.id,
    versionId: v.id,
    version: v.version,
    spec: next,
    result: priced,
    diff: baseline ? diffQuotes(baseline, priced) : null,
    changeSummary: null,
    notApplied: rejected.map((r) => r.reason),
    rejected,
  };
}

// ---------------------------------------------------------------------------
// Undo a change: the previous version's spec becomes a new version (history is never rewritten)

export async function undoChange(deps: ServiceDeps, input: CommonInput & { versionId: string }): Promise<Outcome> {
  const v = check(
    await deps.db.from('quote_versions').select('job_id, parent_version_id').eq('id', input.versionId).eq('workspace_id', input.workspaceId).maybeSingle(),
    'version load',
  ) as { job_id: string; parent_version_id: string | null } | null;
  if (!v) return fail('Quote not found.', 'Sebut harga tidak dijumpai.');
  const job = await loadJob(deps.db, v.job_id, input.workspaceId);
  if (!job) return fail('Job not found.', 'Kerja tidak dijumpai.');
  if (job.current_version_id !== input.versionId) return fail('A newer version exists — nothing undone.', 'Versi lebih baru wujud — tiada perubahan.');
  if (!v.parent_version_id) return fail('This is the first version — nothing to undo.', 'Ini versi pertama — tiada untuk dibatalkan.');
  const parent = check(await deps.db.from('quote_versions').select('spec').eq('id', v.parent_version_id).maybeSingle(), 'version load') as { spec: JobSpec } | null;
  if (!parent) return fail('Previous version not found.', 'Versi sebelum tidak dijumpai.');
  const loaded = await loadContext(deps.db, input.workspaceId, input.actor, { excludeJobId: job.id });
  if (!hasRateCard(loaded)) return { kind: 'no_rate_card' };
  const spec = JobSpecSchema.parse(parent.spec);
  const priced = priceSpec(spec, loaded.ctx, await paymentsFor(deps.db, job.id));
  const baseline = await baselineFor(deps.db, job);
  const ver = await createVersion(deps, loaded, input, { jobId: job.id, spec, result: priced, parentId: job.current_version_id, changeRequestId: null });
  await logEvent(deps.db, { workspaceId: input.workspaceId, type: 'change.undone', source: loaded.source, actorId: input.actor.userId, jobId: job.id, versionId: ver.id, payload: { version: ver.version } });
  return {
    kind: 'draft', jobId: job.id, versionId: ver.id, version: ver.version, spec, result: priced,
    diff: baseline ? diffQuotes(baseline, priced) : null, changeSummary: { en: 'Change undone — back to the previous quote', ms: 'Perubahan dibatalkan' }, notApplied: [],
  };
}
