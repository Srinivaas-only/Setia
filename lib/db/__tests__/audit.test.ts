/**
 * B77 tests — audit trail mapping (lib/db/queries/audit.ts).
 * Pure functions: auditNodeFor / jobAuditTimeline / maskActor /
 * sourceBadgeKey / auditCsv. No DB needed.
 *
 * Privacy acceptance: the timeline and CSV never include transcript or
 * payload bodies — only type labels, times, sources and versions.
 */

import { describe, it, expect } from 'vitest';
import { auditNodeFor, jobAuditTimeline, maskActor, sourceBadgeKey, auditCsv, type AuditEventRow } from '../queries/audit';
import { en } from '@/lib/i18n/en';

const S = en.auditTimeline;

const ev = (type: string, payload: Record<string, unknown> = {}, created = '2026-12-05T10:00:00.000Z'): AuditEventRow => ({
  id: 1,
  created_at: created,
  type,
  source: 'real_user',
  job_id: 'job-1',
  payload,
});

describe('jobAuditTimeline', () => {
  it('maps lifecycle events to nodes in time order', () => {
    const nodes = jobAuditTimeline(
      [
        ev('payment.recorded', { amount_sen: 2250000 }, '2026-12-05T14:00:00.000Z'),
        ev('input.received', {}, '2026-12-05T09:00:00.000Z'),
        ev('quote.version_created', { version: 1 }, '2026-12-05T11:00:00.000Z'),
        ev('approval.granted', { version: 1 }, '2026-12-05T12:00:00.000Z'),
      ],
      S,
    );
    expect(nodes.map((n) => n.kind)).toEqual(['input_received', 'version_created', 'approval', 'payment']);
    expect(nodes[3]!.amount_sen).toBe(2_250_000);
    expect(nodes[1]!.version).toBe(1);
  });

  it('skips non-timeline event types (extraction.*, ratecard.*, …)', () => {
    const nodes = jobAuditTimeline([ev('extraction.field_marked'), ev('ratecard.imported'), ev('telegram.update')], S);
    expect(nodes).toEqual([]);
  });

  it('PRIVACY: timeline nodes never carry transcript or payload text', () => {
    const nodes = jobAuditTimeline(
      [ev('input.received', { transcript: 'Eh bro, for the dinner at MITEC…' })],
      S,
    );
    const json = JSON.stringify(nodes);
    expect(json).not.toContain('MITEC');
    expect(json).not.toContain('transcript');
  });

  it('client viewed + accepted mapped', () => {
    const nodes = jobAuditTimeline([ev('quote.viewed', { version: 2 }), ev('quote.accepted', { version: 2 })], S);
    expect(nodes.map((n) => n.kind)).toEqual(['client_viewed', 'client_accepted']);
  });
});

describe('maskActor', () => {
  it('masks the local part, keeps the domain', () => {
    expect(maskActor('amir@tsl.com.my')).toBe('a***@tsl.com.my');
  });
  it('null / malformed → dash', () => {
    expect(maskActor(null)).toBe('—');
    expect(maskActor('nope')).toBe('—');
  });
});

describe('sourceBadgeKey', () => {
  it('maps every enum value and others', () => {
    expect(sourceBadgeKey('real_user')).toBe('real');
    expect(sourceBadgeKey('real_revoiced')).toBe('revoiced');
    expect(sourceBadgeKey('team_test')).toBe('team_test');
    expect(sourceBadgeKey('judge_sandbox')).toBe('sandbox');
    expect(sourceBadgeKey('seed')).toBe('seed');
    expect(sourceBadgeKey('weird')).toBe('other');
  });
});

describe('auditCsv', () => {
  it('exports type/time/source/job only — no payload bodies', () => {
    const csv = auditCsv([ev('approval.granted', { version: 1, secret: 'should-not-appear' })]);
    expect(csv).toContain('approval.granted');
    expect(csv).toContain('real_user');
    expect(csv).not.toContain('should-not-appear');
    expect(csv.split('\n')[0]).toBe('time_myt,type,source,job_id');
  });
  it('escapes quotes in values', () => {
    const csv = auditCsv([{ id: 2, created_at: '2026-12-05T10:00:00.000Z', type: 'a"b', source: 'seed', job_id: null, payload: {} }]);
    expect(csv).toContain('"a""b"');
  });
});

describe('auditNodeFor', () => {
  it('null for unknown types', () => {
    expect(auditNodeFor(ev('mystery.type'), S)).toBeNull();
  });
});
