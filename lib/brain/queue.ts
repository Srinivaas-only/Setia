/**
 * lib/brain/queue.ts — client-side pacing queue (TECH §9.1, B48).
 *
 * Events go into a queue; each is RENDERED no earlier than the previous
 * stage's min display time, so fast servers still look deliberate and
 * cached sample runs replay identically. Pure bookkeeping — no timers, no
 * Date.now(): the caller drives time via releaseAt(nowMs) (rAF/setInterval
 * on the component side). reduceMotion releases everything immediately.
 */

import type { PipelineEvent } from '@/lib/pipeline/emitter';

/** §9.1 stage minimums per event type (ms). */
const STAGE_MIN: Record<string, number> = {
  'run.started': 0,
  'audio.received': 600, // stage 1 Listen (waveform draw)
  'asr.done': 800, // stage 2 Transcribe (typewriter min)
  'extract.chip': 120, // stage 3 Understand (per chip stagger)
  'resolve.line': 150, // stage 4 Match (per arrow)
  ops: 500,
  'price.line': 180, // stage 5 Price (per receipt line)
  'price.unpriced': 180,
  'price.totals': 500, // totals count-up at the end of the receipt
  'capacity.result': 300, // stage 6 Check (per badge)
  question: 0, // stage 7a (after capacity min)
  diff: 900, // stage 7b (receipt split)
  'draft.ready': 0, // stage 8
  state: 0,
  'run.error': 0,
  'run.done': 0,
};

/** True min display for an event type (unknown types: 0). */
export function stageMinFor(type: string): number {
  return STAGE_MIN[type] ?? 0;
}

export type QueuedEvent = {
  type: string;
  event?: PipelineEvent;
  /** Caller-set per-event minimum (chips stagger by index, etc.). */
  min: number;
};

export type PacingQueueOptions = {
  /** prefers-reduced-motion: everything releases instantly. */
  reduceMotion?: boolean;
};

export class PacingQueue {
  private pending: QueuedEvent[] = [];
  /** Earliest clock time the HEAD event may be displayed. */
  private readyAt = 0;
  private readonly reduceMotion: boolean;

  constructor(opts: PacingQueueOptions = {}) {
    this.reduceMotion = Boolean(opts.reduceMotion);
  }

  /** Queue one event; min defaults to the §9.1 stage minimum. */
  push(event: PipelineEvent, min?: number): void;
  push(item: QueuedEvent): void;
  push(a: PipelineEvent | QueuedEvent, min?: number): void {
    const item: QueuedEvent =
      typeof (a as PipelineEvent).type === 'string' && (a as PipelineEvent).type !== undefined && 'min' in (a as QueuedEvent)
        ? { type: (a as QueuedEvent).type, min: (a as QueuedEvent).min, event: (a as QueuedEvent).event }
        : { type: (a as PipelineEvent).type, event: a as PipelineEvent, min: min ?? stageMinFor((a as PipelineEvent).type) };
    this.pending.push(item);
  }

  /**
   * Events whose pacing time has arrived at clock `nowMs`. One-shot.
   * §9.1: an event is rendered no earlier than the PREVIOUS event's stage
   * min display time — each event's `min` gates its successor, and the
   * first pending event waits only for `readyAt` (initially 0).
   */
  releaseAt(nowMs: number): QueuedEvent[] {
    if (this.pending.length === 0) return [];
    if (this.reduceMotion) {
      const out = this.pending;
      this.pending = [];
      return out;
    }
    const out: QueuedEvent[] = [];
    while (this.pending.length > 0 && nowMs >= this.readyAt) {
      const e = this.pending.shift()!;
      // display time = nowMs (≥ readyAt); the event's stage min then gates
      // the next event
      this.readyAt = nowMs + e.min;
      out.push(e);
    }
    return out;
  }

  /** Everything not yet released (skip button / teardown). */
  flush(): QueuedEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  get size(): number {
    return this.pending.length;
  }
}
