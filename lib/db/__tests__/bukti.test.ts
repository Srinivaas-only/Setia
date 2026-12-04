/**
 * B65 tests — bukti stats source separation (TECH §7.10, §8.10).
 * Pure reducer (aggregateBukti) over synthetic events rows; no DB needed
 * (the DB reads run against `supabase start` in CI/integration, same skip
 * pattern as rls.test.ts).
 *
 * BUILD_PLAN acceptance: "Test: sandbox approve and team_test quote leave
 * all TSL numbers unchanged" — i.e. judge_sandbox + team_test + seed rows
 * must not move a single headline number, while real_user rows do.
 */

import { describe, it, expect } from 'vitest';
import { aggregateBukti, type BuktiEventRow } from '../queries/bukti';

const OPTS = {
  since: '2026-12-05',
  totalQuotedSen: 0,
  approvalMinutes: [],
  baselineMedianMinutes: 240,
};

const real = (type: string, day = '2026-12-05', payload: Record<string, unknown> = {}): BuktiEventRow => ({
  type,
  source: 'real_user',
  created_at: `${day}T10:00:00.000Z`,
  payload,
});

describe('aggregateBukti — source separation', () => {
  it('counts real_user headline numbers', () => {
    const stats = aggregateBukti(
      [
        real('quote.version_created', '2026-12-05', { version: 1 }),
        real('quote.version_created', '2026-12-05', { version: 2 }), // v2 not a new quote
        real('approval.granted'),
        real('change.applied'),
        real('question.asked'),
        real('capacity.clash_detected'),
        real('subrental.drafted'),
      ],
      OPTS,
    );
    expect(stats.quotes_generated).toBe(1);
    expect(stats.quotes_approved).toBe(1);
    expect(stats.change_orders).toBe(1);
    expect(stats.questions_asked).toBe(1);
    expect(stats.clashes_raised).toBe(1);
    expect(stats.subrental_alerts).toBe(1);
    expect(stats.daily).toEqual([{ date: '2026-12-05', quotes: 1, changes: 1 }]);
  });

  it('ACCEPTANCE: sandbox approvals and team_test/seed quotes leave ALL numbers unchanged', () => {
    const clean = aggregateBukti([real('quote.version_created', '2026-12-05', { version: 1 }), real('approval.granted')], OPTS);
    const polluted = aggregateBukti(
      [
        real('quote.version_created', '2026-12-05', { version: 1 }),
        real('approval.granted'),
        // sandbox runs (incl. approvals) — excluded, counted in the disclosure
        { type: 'sandbox.run', source: 'judge_sandbox', created_at: '2026-12-05T11:00:00.000Z', payload: {} },
        { type: 'sandbox.approve', source: 'judge_sandbox', created_at: '2026-12-05T11:05:00.000Z', payload: {} },
        { type: 'sandbox.approve', source: 'judge_sandbox', created_at: '2026-12-05T11:06:00.000Z', payload: {} },
        // team test quote — never counted
        { type: 'quote.version_created', source: 'team_test', created_at: '2026-12-05T12:00:00.000Z', payload: { version: 1 } },
        { type: 'approval.granted', source: 'team_test', created_at: '2026-12-05T12:01:00.000Z', payload: {} },
        // seed rows — never counted
        { type: 'quote.version_created', source: 'seed', created_at: '2026-12-05T09:00:00.000Z', payload: { version: 1 } },
      ],
      OPTS,
    );
    expect(polluted.quotes_generated).toBe(clean.quotes_generated);
    expect(polluted.quotes_approved).toBe(clean.quotes_approved);
    expect(polluted.change_orders).toBe(clean.change_orders);
    expect(polluted.questions_asked).toBe(clean.questions_asked);
    expect(polluted.clashes_raised).toBe(clean.clashes_raised);
    expect(polluted.subrental_alerts).toBe(clean.subrental_alerts);
    expect(polluted.daily).toEqual(clean.daily);
    // the sandbox rows ARE disclosed separately
    expect(polluted.sandbox_runs_excluded).toBe(3);
  });

  it('real_revoiced counts returned separately, never in the headline', () => {
    const stats = aggregateBukti(
      [
        real('quote.version_created', '2026-12-06', { version: 1 }),
        { type: 'quote.version_created', source: 'real_revoiced', created_at: '2026-12-06T10:00:00.000Z', payload: { version: 1 } },
        { type: 'change.applied', source: 'real_revoiced', created_at: '2026-12-06T11:00:00.000Z', payload: {} },
        real('change.applied', '2026-12-06'),
      ],
      OPTS,
    );
    // headline = real_user only
    expect(stats.quotes_generated).toBe(1);
    expect(stats.change_orders).toBe(1);
    // revoiced disclosed separately (quotes_generated + versionCreated events)
    expect(stats.revoiced.quotes).toBe(1);
    expect(stats.revoiced.changes).toBe(1);
    // both sources land in the 14-day activity chart
    expect(stats.daily[0]).toEqual({ date: '2026-12-06', quotes: 2, changes: 2 });
  });

  it('extraction accuracy from field marks; null when none', () => {
    const withMarks = aggregateBukti(
      [
        { type: 'extraction.field_marked', source: 'real_user', created_at: '2026-12-05T10:00:00.000Z', payload: { correct: true } },
        { type: 'extraction.field_marked', source: 'real_user', created_at: '2026-12-05T10:01:00.000Z', payload: { correct: true } },
        { type: 'extraction.field_marked', source: 'real_user', created_at: '2026-12-05T10:02:00.000Z', payload: { correct: false } },
        { type: 'extraction.field_marked', source: 'team_test', created_at: '2026-12-05T10:03:00.000Z', payload: { correct: true } },
      ],
      OPTS,
    );
    expect(withMarks.extraction_accuracy).toEqual({ fields_marked: 3, correct: 2, pct_bps: 6_667 });
    const none = aggregateBukti([], OPTS);
    expect(none.extraction_accuracy).toBeNull();
  });

  it('daily chart keeps the last 14 days only', () => {
    const events: BuktiEventRow[] = [];
    for (let i = 0; i < 20; i++) {
      const day = `2026-12-${String(1 + i).padStart(2, '0')}`; // UTC-safe literal dates
      events.push(real('quote.version_created', day, { version: 1 }));
    }
    const stats = aggregateBukti(events, OPTS);
    expect(stats.daily).toHaveLength(14);
    expect(stats.daily[0]!.date).toBe('2026-12-07');
    expect(stats.daily[13]!.date).toBe('2026-12-20');
  });

  it('median minutes to approval (odd, even, none)', () => {
    expect(aggregateBukti([], { ...OPTS, approvalMinutes: [10, 2, 30] }).median_minutes_to_approval).toBe(10);
    expect(aggregateBukti([], { ...OPTS, approvalMinutes: [10, 2, 30, 44] }).median_minutes_to_approval).toBe(20);
    expect(aggregateBukti([], OPTS).median_minutes_to_approval).toBeNull();
  });
});
