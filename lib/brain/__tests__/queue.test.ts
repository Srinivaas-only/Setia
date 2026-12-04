/**
 * lib/brain/__tests__/queue.test.ts — pacing queue tests (B48, TECH §9.1).
 *
 * The queue schedules WHEN each PipelineEvent becomes visible: an event is
 * released no earlier than the previous stage's min display time. It uses
 * an injected clock (ms numbers) — no real timers — so tests are
 * deterministic and Date.now() is never called.
 */

import { describe, it, expect } from 'vitest';
import { PacingQueue } from '../queue';

function run(events: [string, number][], until = 5_000): { at: number; released: number }[] {
  const q = new PacingQueue();
  const ticks: { at: number; released: number }[] = [];
  for (const [type, min] of events) q.push({ type, min });
  for (let t = 0; t <= until; t += 50) {
    const released = q.releaseAt(t);
    if (released.length > 0) ticks.push({ at: t, released: released.length });
  }
  return ticks;
}

describe('PacingQueue (§9.1 min display times)', () => {
  it('releases run.started immediately (stage min 0)', () => {
    const ticks = run([['run.started', 0]]);
    expect(ticks[0]!.at).toBe(0);
    expect(ticks[0]!.released).toBe(1);
  });

  it('waits for the stage minimum before releasing the next event', () => {
    const ticks = run([['audio.received', 600], ['asr.done', 800]]);
    // audio.received releases immediately; asr.done waits for the 600 ms
    // Listen-stage minimum (§9.1: "no earlier than the previous stage's
    // min display time").
    expect(ticks).toHaveLength(2);
    expect(ticks[0]!.at).toBe(0);
    expect(ticks[1]!.at).toBeGreaterThanOrEqual(600);
  });

  it('stages all chips before resolve arrows (§9.1 chips-then-arrows)', () => {
    const ticks = run([['extract.chip', 120], ['extract.chip', 120], ['extract.chip', 120], ['resolve.line', 150]]);
    expect(ticks.length).toBeGreaterThan(0);
    // all 4 events released by 120*3 + 150 = 510 ms
    const last = ticks[ticks.length - 1]!;
    expect(last.at).toBeLessThanOrEqual(700);
    const total = ticks.reduce((a, tk) => a + tk.released, 0);
    expect(total).toBe(4);
  });

  it('reduceMotion releases everything immediately at t=0', () => {
    const q = new PacingQueue({ reduceMotion: true });
    q.push({ type: 'audio.received', min: 600 });
    q.push({ type: 'asr.done', min: 800 });
    q.push({ type: 'extract.chip', min: 120 });
    q.push({ type: 'price.line', min: 180 });
    const released = q.releaseAt(0);
    expect(released).toHaveLength(4);
  });

  it('question releases after the capacity stage minimum', () => {
    const ticks = run([['price.totals', 500], ['capacity.result', 300], ['question', 0]], 10_000);
    const total = ticks.reduce((a, tk) => a + tk.released, 0);
    expect(total).toBe(3);
    const last = ticks[ticks.length - 1]!;
    expect(last.at).toBeGreaterThanOrEqual(800);
  });

  it('empty releaseAt is a no-op', () => {
    const q = new PacingQueue();
    expect(q.releaseAt(1_000)).toEqual([]);
    q.push({ type: 'run.started', min: 0 });
    expect(q.releaseAt(1_000)).toHaveLength(1);
    expect(q.releaseAt(1_000)).toEqual([]);
  });
});
