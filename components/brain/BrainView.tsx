/**
 * components/brain/BrainView.tsx — the animated pipeline replay (TECH §9,
 * B48). Consumes PipelineEvents (live SSE or replayed), paces them through
 * PacingQueue (§9.1 min display times), renders stages 1–8: Waveform,
 * TranscriptTyper, SpecChips + MatchArrows, Receipt, CapacityBadges,
 * QuestionCard. `prefers-reduced-motion` → instant with ≤150 ms fades.
 * Elapsed timer (top-right) from the first event's server `at`.
 */

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { PacingQueue, type QueuedEvent } from '@/lib/brain/queue';
import type { PipelineEvent } from '@/lib/pipeline/emitter';
import type { QuoteLine, UnpricedLine, QuoteTotals, CapacityReport } from '@/lib/engine/types';
import type { QuestionDTO } from '@/lib/pipeline/emitter';
import { Waveform } from './Waveform';
import { TranscriptTyper } from './TranscriptTyper';
import { SpecChips } from './SpecChips';
import { MatchArrows } from './MatchArrows';
import { Receipt } from './Receipt';
import { CapacityBadges } from './CapacityBadges';

export type BrainViewStrings = {
  transcript: string;
  spec: string;
  match: string;
  receipt: string;
  capacity: string;
  question: string;
  ready: string;
  error: string;
  skip: string;
  receiptSubtotal: string;
  receiptTotal: string;
  receiptDeposit: string;
  receiptAutoTag: string;
  receiptUnpriced: string;
};

export type BrainViewProps = {
  events: PipelineEvent[];
  strings: BrainViewStrings;
  /** Fires when the paced replay exhausts the queue (demo page uses it). */
  onDone?: () => void;
  /** B66: ✓/✗ feedback marks (Brain tab only). */
  feedback?: Record<string, boolean>;
  onToggleFeedback?: (fieldPath: string, correct: boolean) => void;
};

type Visible = {
  waveform: { durationS: number; peaks: number[] } | null;
  transcript: { text: string; spans: { start: number; end: number; lang: 'ms' | 'en' }[] } | null;
  chips: { field: string; label: string; lineId?: string; confidence: number; low: boolean }[];
  arrows: { lineId: string; freeText: string; itemName: string | null; confidence: number }[];
  lines: QuoteLine[];
  unpriced: UnpricedLine[];
  totals: QuoteTotals | null;
  capacity: CapacityReport | null;
  question: QuestionDTO | null;
  ready: boolean;
  error: string | null;
};

const EMPTY: Visible = {
  waveform: null,
  transcript: null,
  chips: [],
  arrows: [],
  lines: [],
  unpriced: [],
  totals: null,
  capacity: null,
  question: null,
  ready: false,
  error: null,
};

function applyEvent(v: Visible, q: QueuedEvent): Visible {
  const e = q.event;
  if (!e) return v;
  return applyPipelineEvent(v, e);
}

function applyPipelineEvent(v: Visible, e: PipelineEvent): Visible {
  switch (e.type) {
    case 'audio.received':
      return { ...v, waveform: { durationS: e.duration_s, peaks: e.peaks } };
    case 'asr.done':
      return { ...v, transcript: { text: e.text, spans: e.spans } };
    case 'extract.chip':
      return {
        ...v,
        chips: [...v.chips, { field: e.field, label: e.label, lineId: e.line_id, confidence: e.confidence, low: e.low }],
      };
    case 'resolve.line':
      return {
        ...v,
        arrows: [...v.arrows, { lineId: e.line_id, freeText: e.free_text, itemName: e.item_name ?? e.item_code, confidence: e.confidence }],
      };
    case 'price.line':
      return { ...v, lines: [...v.lines, e.line] };
    case 'price.unpriced':
      return { ...v, unpriced: [...v.unpriced, e.line] };
    case 'price.totals':
      return { ...v, totals: e.totals };
    case 'capacity.result':
      return { ...v, capacity: e.report };
    case 'question':
      return { ...v, question: e.question };
    case 'draft.ready':
      return { ...v, ready: true };
    case 'run.error':
      return { ...v, error: e.message };
    default:
      return v;
  }
}

export function BrainView({ events, strings, onDone, feedback, onToggleFeedback }: BrainViewProps): React.ReactElement {
  const reduceMotion = useMemo(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const [visible, setVisible] = useState<Visible>(EMPTY);
  const [elapsedS, setElapsedS] = useState(0);
  const queueRef = useRef<PacingQueue | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (events.length === 0) return;
    const queue = new PacingQueue({ reduceMotion });
    for (const e of events) queue.push(e);
    queueRef.current = queue;

    const t0 = performance.now();
    const startedAt = Date.parse(events[0]!.at);
    const tick = (): void => {
      const nowMs = performance.now() - t0;
      const released = queue.releaseAt(nowMs);
      if (released.length > 0) {
        setVisible((v) => released.reduce(applyEvent, v));
      }
      setElapsedS(Math.max(0, (Date.now() - startedAt) / 1000));
      if (queue.size > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        onDone?.();
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, reduceMotion]);

  function skip(): void {
    const released = queueRef.current?.flush() ?? [];
    if (released.length > 0) setVisible((v) => released.reduce(applyEvent, v));
    onDone?.();
  }

  return (
    <div className="relative space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="absolute right-4 top-4 flex items-center gap-3 text-xs text-slate-400">
        <span className="tabular-nums" suppressHydrationWarning>
          {elapsedS.toFixed(1)}s
        </span>
        <button type="button" onClick={skip} className="rounded-full px-2 py-1 hover:bg-slate-100">
          {strings.skip}
        </button>
      </div>

      {visible.waveform ? <Waveform peaks={visible.waveform.peaks} durationS={visible.waveform.durationS} /> : null}

      {visible.transcript ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.transcript}</h3>
          <TranscriptTyper text={visible.transcript.text} spans={visible.transcript.spans} />
        </section>
      ) : null}

      {visible.chips.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.spec}</h3>
          <SpecChips chips={visible.chips} feedback={feedback} onToggleFeedback={onToggleFeedback} />
        </section>
      ) : null}

      {visible.arrows.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.match}</h3>
          <MatchArrows arrows={visible.arrows} />
        </section>
      ) : null}

      {visible.lines.length > 0 || visible.totals ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.receipt}</h3>
          <Receipt
            lines={visible.lines}
            unpriced={visible.unpriced}
            totals={visible.totals}
            strings={{
              subtotal: strings.receiptSubtotal,
              total: strings.receiptTotal,
              deposit: strings.receiptDeposit,
              autoTag: strings.receiptAutoTag,
              unpriced: strings.receiptUnpriced,
            }}
          />
        </section>
      ) : null}

      {visible.capacity ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{strings.capacity}</h3>
          <CapacityBadges report={visible.capacity} />
        </section>
      ) : null}

      {visible.question ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h3 className="text-sm font-semibold text-amber-900">{strings.question}</h3>
          <p className="mt-1 text-sm text-amber-900">{visible.question.question}</p>
        </section>
      ) : null}

      {visible.ready ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{strings.ready}</p>
      ) : null}

      {visible.error ? (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{strings.error}: {visible.error}</p>
      ) : null}
    </div>
  );
}
