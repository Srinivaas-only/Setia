/**
 * lib/pipeline/__tests__/sandbox-tokens.test.ts — sandbox token tests
 * (B60, TECH §7.9 / §11.1). Session token = HMAC-signed {sid, iat}; state
 * token = HMAC-signed gzip+base64 JSON (≤ 32 KB, versions truncated to 3).
 * Tampered tokens must be rejected; Zod re-validates the payload shape.
 */

import { describe, it, expect } from 'vitest';
import {
  signSessionToken,
  verifySessionToken,
  encodeSandboxState,
  decodeSandboxState,
  type SandboxState,
} from '../sandbox';

const SECRET = 'test-sandbox-secret';

function sampleState(): SandboxState {
  return {
    company: 'demo-av',
    spec: {
      schema_version: 1,
      title: 'MITEC dinner, 1,500 pax',
      event_type: 'corporate dinner',
      venue: { label: 'MITEC, KL', city: 'KL' },
      show_dates: ['2026-12-14'],
      rehearsal_dates: [],
      pax: 1500,
      hours_per_day: null,
      flags: {},
      client_label: 'Client A',
      language: 'mixed',
      field_confidence: {},
      assumptions: [],
      next_line_seq: 7,
      lines: [],
    },
    versions: [
      { version: 1, snapshot: null as unknown as SandboxState['versions'][number]['snapshot'] },
    ],
    open_question: null,
    payments_sen: [2250000],
  };
}

describe('sandbox session tokens', () => {
  it('round-trips a session token', () => {
    const token = signSessionToken('sid-123', 1_000, SECRET);
    const parsed = verifySessionToken(token, 2_000, SECRET);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.sid).toBe('sid-123');
  });

  it('rejects a token signed with a different secret', () => {
    const token = signSessionToken('sid-123', 1_000, SECRET);
    const parsed = verifySessionToken(token, 2_000, 'other-secret');
    expect(parsed.ok).toBe(false);
  });

  it('rejects expired sessions (24 h)', () => {
    const token = signSessionToken('sid-123', 0, SECRET);
    const parsed = verifySessionToken(token, (24 * 3600 + 10) * 1000, SECRET);
    expect(parsed.ok).toBe(false);
  });

  it('rejects tampered payloads', () => {
    const token = signSessionToken('sid-123', 1_000, SECRET);
    const [b64, sig] = token.split('.');
    const tampered = `${b64!.slice(0, -2)}AA.${sig}`;
    const parsed = verifySessionToken(tampered, 2_000, SECRET);
    expect(parsed.ok).toBe(false);
  });
});

describe('sandbox state tokens', () => {
  it('round-trips a state token', () => {
    const state = sampleState();
    const token = encodeSandboxState(state, SECRET);
    const back = decodeSandboxState(token, SECRET);
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.state.company).toBe('demo-av');
      expect(back.state.payments_sen).toEqual([2250000]);
    }
  });

  it('truncates versions to the last 3', () => {
    const state = sampleState();
    state.versions = [1, 2, 3, 4, 5].map((v) => ({ version: v, snapshot: null as unknown as SandboxState['versions'][number]['snapshot'] }));
    const token = encodeSandboxState(state, SECRET);
    const back = decodeSandboxState(token, SECRET);
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.state.versions.map((v) => v.version)).toEqual([3, 4, 5]);
    }
  });

  it('rejects a tampered state token', () => {
    const token = encodeSandboxState(sampleState(), SECRET);
    const back = decodeSandboxState(`${token.slice(0, -4)}AAAA`, SECRET);
    expect(back.ok).toBe(false);
  });

  it('caps the encoded state at 32 KB', () => {
    const state = sampleState();
    (state.spec as { assumptions: string[] }).assumptions = Array.from({ length: 400 }, () => 'x'.repeat(160));
    const token = encodeSandboxState(state, SECRET);
    expect(token.length).toBeLessThanOrEqual(32 * 1024);
  });
});
