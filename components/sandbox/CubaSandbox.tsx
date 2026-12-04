/**
 * components/sandbox/CubaSandbox.tsx — the /cuba demo shell (TECH §8.2, B62).
 * Client component: POST /api/sandbox/session → run (SSE POST stream via
 * eventsource-parser) → answer → approve, all stateless against the state
 * token. Company switcher resets everything. Sample cards play team audio
 * from /public/samples when present (B59 human task — cards degrade to
 * send-only until then). Right rail: question, approve panel (reply copy,
 * PDF download from base64, client-page preview), diff, capacity badges,
 * version timeline. Mobile-first; tap targets ≥ 44px; money right-aligned
 * tabular via formatRM only; no emoji; lucide icons.
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createParser, type EventSourceMessage } from 'eventsource-parser';
import { Check, Copy, Download, ExternalLink, Mic, Play, RefreshCw, Send, SquarePen, TriangleAlert } from 'lucide-react';
import type { PipelineEvent, QuestionDTO } from '@/lib/pipeline/emitter';
import type { QuoteDiff } from '@/lib/engine/diff';
import { formatRM } from '@/lib/engine/money';
import { BrainView } from '@/components/brain/BrainView';
import { CapacityBadges } from '@/components/brain/CapacityBadges';
import { DiffView } from '@/components/diff/DiffView';
import { Recorder } from '@/components/sandbox/Recorder';
import type { Dict } from '@/lib/i18n';

type CubaStrings = Dict['cuba'];

type SampleMeta = {
  id: string;
  company: string;
  title: string;
  language: string;
  transcript_preview: string;
  audio_url?: string;
  needs_state?: string;
};

type Session = {
  session_token: string;
  companies: { slug: string; name: string }[];
  samples: SampleMeta[];
};

type Phase =
  | 'idle'
  | 'running'
  | 'question'
  | 'draft_ready'
  | 'approved'
  | 'rate_limited'
  | 'error';

type Approved = {
  reply_draft: string;
  pdf_base64: string;
  quote_page_preview_url: string;
  total_rm: string;
};

const AV_SLUG = 'demo-av';
const DAPUR_SLUG = 'demo-dapur';

export function CubaSandbox({ strings }: { strings: CubaStrings }): React.ReactElement {
  const [session, setSession] = useState<Session | null>(null);
  const [company, setCompany] = useState<string>(AV_SLUG);
  const [phase, setPhase] = useState<Phase>('idle');
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [stateToken, setStateToken] = useState<string | null>(null);
  const [openQuestion, setOpenQuestion] = useState<QuestionDTO | null>(null);
  const [diff, setDiff] = useState<QuoteDiff | null>(null);
  const [versionTimeline, setVersionTimeline] = useState<{ version: number; totalSen: number | null }[]>([]);
  const [approved, setApproved] = useState<Approved | null>(null);
  const [text, setText] = useState('');
  const [answerBusy, setAnswerBusy] = useState(false);
  const [approveBusy, setApproveBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const runAbort = useRef<AbortController | null>(null);

  const brainStrings = {
    transcript: 'Transcript',
    spec: 'What Setia understood',
    match: 'Matched to rate card',
    receipt: 'Quote',
    capacity: 'Gear check',
    question: 'Question',
    ready: 'Draft ready — approve when you are.',
    error: 'Run failed',
    skip: 'Skip',
    receiptSubtotal: 'Subtotal',
    receiptTotal: 'Total',
    receiptDeposit: 'Deposit',
    receiptAutoTag: 'auto',
    receiptUnpriced: 'needs your answer',
  };

  // ---- session bootstrap --------------------------------------------------
  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        const res = await fetch('/api/sandbox/session', { method: 'POST' });
        if (!res.ok) return;
        const body = (await res.json()) as Session;
        setSession(body);
      } catch {
        // session fetch failed — the retry buttons surface errors later
      }
    };
    void load();
  }, []);

  const reset = useCallback((): void => {
    runAbort.current?.abort();
    runAbort.current = null;
    setPhase('idle');
    setEvents([]);
    setStateToken(null);
    setOpenQuestion(null);
    setDiff(null);
    setVersionTimeline([]);
    setApproved(null);
    setText('');
    setCopied(false);
  }, []);

  const switchCompany = useCallback(
    (slug: string): void => {
      setCompany(slug);
      reset();
    },
    [reset],
  );

  // ---- run (SSE POST stream) ----------------------------------------------
  const run = useCallback(
    async (input: { sample_id?: string; text?: string; state?: string }): Promise<void> => {
      if (!session) return;
      setPhase('running');
      setEvents([]);
      setApproved(null);
      setCopied(false);
      const controller = new AbortController();
      runAbort.current = controller;
      try {
        const res = await fetch('/api/sandbox/run', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_token: session.session_token,
            company,
            ...(input.sample_id ? { sample_id: input.sample_id } : {}),
            ...(input.text ? { text: input.text } : {}),
            ...(input.state && !input.sample_id ? { state: input.state } : {}),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
          if (body?.error?.code === 'RATE_LIMITED') setPhase('rate_limited');
          else setPhase('error');
          return;
        }
        if (!res.body) {
          setPhase('error');
          return;
        }
        const parser = createParser({
          onEvent(ev: EventSourceMessage): void {
            if (!ev.event) return;
            try {
              const parsed = JSON.parse(ev.data) as PipelineEvent;
              setEvents((prev) => [...prev, parsed]);
              if (parsed.type === 'state') {
                setStateToken(parsed.state_token);
              }
              if (parsed.type === 'question') {
                setOpenQuestion(parsed.question);
                setPhase('question');
              }
              if (parsed.type === 'draft.ready') {
                setOpenQuestion(null);
                setPhase('draft_ready');
              }
              if (parsed.type === 'diff') {
                setDiff(parsed.diff);
              }
              if (parsed.type === 'price.totals') {
                setVersionTimeline((prev) => {
                  const next = [...prev];
                  next[next.length - 1] = { version: next.length, totalSen: parsed.totals.total_sen };
                  if (next.length === 0) next.push({ version: 1, totalSen: parsed.totals.total_sen });
                  return next;
                });
              }
              if (parsed.type === 'run.error') setPhase('error');
            } catch {
              // malformed frame — ignore
            }
          },
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (value) parser.feed(decoder.decode(value, { stream: true }));
          if (done) break;
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setPhase('error');
      }
    },
    [company, session],
  );

  // ---- answer --------------------------------------------------------------
  const answer = useCallback(
    async (payload: { option_id?: string; free_text?: string }): Promise<void> => {
      if (!session || !stateToken || !openQuestion) return;
      setAnswerBusy(true);
      try {
        const res = await fetch('/api/sandbox/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_token: session.session_token,
            state_token: stateToken,
            question_id: openQuestion.id,
            ...payload,
          }),
        });
        if (!res.ok) {
          setPhase('error');
          return;
        }
        const body = (await res.json()) as {
          state_token: string;
          result: { totals: { total_sen: number } };
          question?: QuestionDTO;
          diff?: QuoteDiff;
        };
        setStateToken(body.state_token);
        setOpenQuestion(body.question ?? null);
        if (body.diff) setDiff(body.diff);
        setVersionTimeline((prev) => [...prev, { version: prev.length + 1, totalSen: body.result.totals.total_sen }]);
        setPhase(body.question ? 'question' : 'draft_ready');
      } catch {
        setPhase('error');
      } finally {
        setAnswerBusy(false);
      }
    },
    [openQuestion, session, stateToken],
  );

  // ---- approve -------------------------------------------------------------
  const approve = useCallback(async (): Promise<void> => {
    if (!session || !stateToken) return;
    setApproveBusy(true);
    try {
      const res = await fetch('/api/sandbox/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_token: session.session_token, state_token: stateToken }),
      });
      if (!res.ok) {
        setPhase('error');
        return;
      }
      const body = (await res.json()) as Approved;
      setApproved(body);
      setPhase('approved');
    } catch {
      setPhase('error');
    } finally {
      setApproveBusy(false);
    }
  }, [session, stateToken]);

  // ---- download PDF from base64 -------------------------------------------
  const downloadPdf = useCallback((): void => {
    if (!approved) return;
    const bytes = Uint8Array.from(atob(approved.pdf_base64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Setia-demo-quote.pdf';
    a.click();
    URL.revokeObjectURL(url);
  }, [approved]);

  const copyReply = useCallback(async (): Promise<void> => {
    if (!approved) return;
    try {
      await navigator.clipboard.writeText(approved.reply_draft);
      setCopied(true);
    } catch {
      // clipboard blocked — the text stays selectable in the panel
    }
  }, [approved]);

  const samples = (session?.samples ?? []).filter((s) => (company === AV_SLUG ? s.company.includes('AV') : !s.company.includes('AV')));
  const companyName = company === AV_SLUG ? strings.companies.av : strings.companies.dapur;
  const lastTotals = [...events].reverse().find((e) => e.type === 'price.totals');
  const lastCapacity = [...events].reverse().find((e) => e.type === 'capacity.result');

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
      {/* header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Setia · {companyName}</h1>
        <button
          type="button"
          onClick={reset}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className="h-4 w-4" aria-hidden /> {strings.reset}
        </button>
      </div>

      {/* demo banner */}
      <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
        <span>{strings.demoBanner}</span>
      </div>

      {/* company switcher */}
      <div className="mb-4">
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-1" role="tablist" aria-label="Company">
          {(
            [
              [AV_SLUG, strings.companies.av],
              [DAPUR_SLUG, strings.companies.dapur],
            ] as const
          ).map(([slug, label]) => (
            <button
              key={slug}
              type="button"
              role="tab"
              aria-selected={company === slug}
              onClick={() => switchCompany(slug)}
              className={`min-h-11 rounded-md px-4 text-sm font-medium ${company === slug ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">{strings.switchResets}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {/* left: samples + input */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{strings.samplesTitle}</h2>
          <div className="space-y-3">
            {samples.map((s) => (
              <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{s.title}</h3>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{s.language}</span>
                </div>
                {s.needs_state ? (
                  <p className="mb-2 text-xs text-slate-500">
                    {strings.startsFrom.replace('{state}', s.needs_state === 'mitec_v1' ? 'MITEC v1, deposit RM22,500 paid' : 'Kenduri v1, RM2,350.02 paid')}
                  </p>
                ) : null}
                <p className="mb-3 line-clamp-2 text-xs text-slate-500">{s.transcript_preview}</p>
                <div className="flex gap-2">
                  {s.audio_url ? (
                    <a
                      href={s.audio_url}
                      className="flex min-h-11 items-center gap-1 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-100"
                    >
                      <Play className="h-4 w-4" aria-hidden /> {strings.play}
                    </a>
                  ) : null}
                  <button
                    type="button"
                    disabled={phase === 'running'}
                    onClick={() => void run({ sample_id: s.id })}
                    className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" aria-hidden /> {strings.sendToSetia}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* recorder + type instead */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-700">
              <Mic className="h-4 w-4" aria-hidden /> Record (60 s)
            </div>
            <Recorder
              maxSeconds={60}
              onRecorded={(blob) => {
                // Custom audio runs the live-ILMU path (in memory only).
                // Until audio upload is wired into the run route, the
                // recorded blob prompts the text fallback (mic_denied hint
                // shows if the browser denied access).
                void blob;
                setMicDenied(true);
              }}
            />
            {micDenied ? <p className="mt-2 text-sm text-amber-700">{strings.micDenied}</p> : null}
            <div className="mt-4 border-t border-slate-100 pt-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700">
                <SquarePen className="h-4 w-4" aria-hidden /> {strings.typeInstead}
              </div>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={4}
                maxLength={1000}
                placeholder={strings.textPlaceholder}
                className="w-full rounded-lg border border-slate-300 p-3 text-sm"
              />
              <button
                type="button"
                disabled={phase === 'running' || text.trim().length === 0}
                onClick={() => void run({ text: text.trim(), ...(stateToken ? { state: stateToken } : {}) })}
                className="mt-2 min-h-11 w-full rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {phase === 'running' ? strings.running : strings.send}
              </button>
            </div>
          </div>
        </section>

        {/* centre: brain view */}
        <section className="min-w-0">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            {events.length === 0 && phase === 'idle' ? (
              <p className="py-16 text-center text-sm text-slate-500">{strings.empty}</p>
            ) : phase === 'rate_limited' ? (
              <div className="py-16 text-center">
                <TriangleAlert className="mx-auto mb-2 h-6 w-6 text-amber-500" aria-hidden />
                <p className="text-sm text-slate-700">{strings.rateLimited}</p>
              </div>
            ) : phase === 'error' ? (
              <div className="py-16 text-center">
                <p className="mb-3 text-sm text-red-600">{strings.errorRetry}</p>
                <button type="button" onClick={reset} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-100">
                  {strings.reset}
                </button>
              </div>
            ) : (
              <BrainView events={events} strings={brainStrings} />
            )}
            {phase === 'running' ? <p className="mt-2 text-center text-xs text-slate-500">{strings.running}</p> : null}
          </div>
        </section>

        {/* right rail */}
        <section className="space-y-4">
          {/* question */}
          {openQuestion && phase === 'question' ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
              <h3 className="mb-2 text-sm font-semibold text-amber-900">{strings.questionTitle}</h3>
              <p className="mb-3 text-sm text-slate-800">{openQuestion.question}</p>
              <div className="space-y-2">
                {openQuestion.options.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={answerBusy}
                    onClick={() => void answer({ option_id: o.id })}
                    className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-left text-sm text-slate-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {answerBusy ? <p className="mt-2 text-xs text-slate-500">…</p> : null}
            </div>
          ) : null}

          {/* diff */}
          {diff ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">{strings.diffTitle}</h3>
              <DiffView
                diff={diff}
                fromVersion={1}
                toVersion={2}
                fromLabel="approved"
                toLabel="draft"
                beforeSpec={null as never}
                afterSpec={null as never}
                strings={{
                  lines: 'Lines',
                  totals: 'Totals',
                  dates: 'Dates',
                  gear: 'Gear',
                  crew: 'Crew',
                  show: 'Show',
                  rehearsal: 'Rehearsal',
                  unchanged: 'Unchanged',
                  personDays: 'person-days',
                  newClashes: 'New clashes',
                }}
              />
            </div>
          ) : null}

          {/* capacity */}
          {lastCapacity && lastCapacity.type === 'capacity.result' ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Gear check</h3>
              <CapacityBadges report={lastCapacity.report} />
            </div>
          ) : null}

          {/* approve */}
          {(phase === 'draft_ready' || phase === 'approved') && stateToken ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              {phase === 'draft_ready' ? (
                <>
                  {lastTotals && lastTotals.type === 'price.totals' ? (
                    <div className="mb-3 flex justify-between tabular-nums">
                      <span className="text-sm text-slate-600">Total</span>
                      <span className="text-right text-lg font-bold text-slate-900">{formatRM(lastTotals.totals.total_sen)}</span>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    disabled={approveBusy}
                    onClick={() => void approve()}
                    className="min-h-11 w-full rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {approveBusy ? strings.approving : strings.approve}
                  </button>
                </>
              ) : null}
              {phase === 'approved' && approved ? (
                <>
                  <h3 className="mb-1 text-sm font-semibold text-emerald-700">{strings.approved}</h3>
                  <p className="mb-2 text-right text-lg font-bold tabular-nums text-slate-900">{approved.total_rm}</p>
                  <div className="mb-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
                    <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{strings.replyDraft}</p>
                    <p className="whitespace-pre-wrap">{approved.reply_draft}</p>
                  </div>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => void copyReply()}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-100"
                    >
                      {copied ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                      {copied ? 'Copied' : strings.copyReply}
                    </button>
                    <button
                      type="button"
                      onClick={downloadPdf}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-100"
                    >
                      <Download className="h-4 w-4" aria-hidden /> {strings.downloadPdf}
                    </button>
                    <a
                      href={approved.quote_page_preview_url}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-100"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden /> {strings.openClientPage}
                    </a>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* version timeline */}
          {versionTimeline.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">{strings.versions}</h3>
              <ol className="space-y-1">
                {versionTimeline.map((v) => (
                  <li key={v.version} className="flex justify-between text-sm tabular-nums">
                    <span className="text-slate-600">v{v.version}</span>
                    <span className="text-right font-medium text-slate-900">{v.totalSen === null ? '—' : formatRM(v.totalSen)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
