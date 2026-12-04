/**
 * lib/pipeline/sandbox.ts — stateless sandbox tokens (TECH §7.9, B60).
 *
 * Session token: HMAC-SHA256 signed `{sid, iat}`, 24 h validity.
 * State token:   HMAC-SHA256 signed, gzip+base64 JSON
 *                `{company, spec, versions:[{version, snapshot}]
 *                 (last 3), open_question, payments_sen}` ≤ 32 KB.
 * Both are verified (signature + Zod re-validation) server-side; the
 * engine always re-prices from the spec — the state token carries data,
 * never trust. Tampered/expired tokens are rejected, never thrown.
 *
 * No secrets in code: SANDBOX_SECRET comes from lib/env (serverEnv).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import type { JobSpec } from '@/lib/domain/jobspec';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';
import type { QuoteResult } from '@/lib/engine/types';

const SESSION_TTL_MS = 24 * 3_600_000;
const MAX_STATE_BYTES = 32 * 1024;
const KEEP_VERSIONS = 3;

// ---------------------------------------------------------------------------
// primitives

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

// ---------------------------------------------------------------------------
// session token: {sid, iat}

const SessionPayload = z.object({
  sid: z.string().min(1).max(64),
  iat: z.number().int().nonnegative(),
});
type SessionPayload = z.infer<typeof SessionPayload>;

export function signSessionToken(sid: string, iatMs: number, secret: string): string {
  const payload = JSON.stringify({ sid, iat: iatMs });
  const body = b64url(Buffer.from(payload, 'utf8'));
  return `${body}.${sign(body, secret)}`;
}

export function verifySessionToken(
  token: string,
  nowMs: number,
  secret: string,
): { ok: true; sid: string; iat: number } | { ok: false } {
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false };
  const [body, sig] = parts as [string, string];
  if (!safeEqual(sig, sign(body, secret))) return { ok: false };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false };
  }
  const parsed = SessionPayload.safeParse(json);
  if (!parsed.success) return { ok: false };
  if (nowMs - parsed.data.iat > SESSION_TTL_MS || nowMs < parsed.data.iat - 60_000) return { ok: false };
  return { ok: true, sid: parsed.data.sid, iat: parsed.data.iat };
}

// ---------------------------------------------------------------------------
// state token: gzip+base64 JSON, last 3 versions, ≤ 32 KB

const OpenQuestionShape = z.object({
  id: z.string(),
  code: z.string(),
  question: z.string(),
  // ops are carried opaquely and re-validated by the ChangeOp schema when
  // the answer flow applies them (Zod strips unknown keys, so they must be
  // declared here to survive the state-token round-trip)
  options: z.array(z.object({ id: z.string(), label: z.string(), ops: z.array(z.any()).optional() })).min(2).max(4),
});

export type SandboxState = {
  company: string;
  spec: JobSpec;
  versions: { version: number; snapshot: QuoteResult | null }[];
  open_question: {
    id: string;
    code: string;
    question: string;
    options: { id: string; label: string; ops?: unknown[] }[];
  } | null;
  payments_sen: number[];
};

const StateShape = z.object({
  company: z.string().min(1).max(40),
  spec: JobSpecSchema,
  versions: z.array(z.object({ version: z.number().int().positive(), snapshot: z.any() })).max(KEEP_VERSIONS),
  open_question: OpenQuestionShape.nullable(),
  payments_sen: z.array(z.number().int()),
});

export function encodeSandboxState(state: SandboxState, secret: string): string {
  const trimmed: SandboxState = {
    ...state,
    versions: state.versions.slice(-KEEP_VERSIONS),
  };
  const json = JSON.stringify(trimmed);
  const body = b64url(gzipSync(Buffer.from(json, 'utf8')));
  const token = `${body}.${sign(body, secret)}`;
  if (token.length > MAX_STATE_BYTES) {
    // last resort: versions without snapshots still replay the summary
    const minimal: SandboxState = { ...trimmed, versions: trimmed.versions.map((v) => ({ version: v.version, snapshot: null })) };
    const minimalJson = JSON.stringify(minimal);
    const minimalBody = b64url(gzipSync(Buffer.from(minimalJson, 'utf8')));
    return `${minimalBody}.${sign(minimalBody, secret)}`;
  }
  return token;
}

export function decodeSandboxState(token: string, secret: string): { ok: true; state: SandboxState } | { ok: false } {
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false };
  const [body, sig] = parts as [string, string];
  if (!safeEqual(sig, sign(body, secret))) return { ok: false };
  try {
    const json = gunzipSync(Buffer.from(body, 'base64url')).toString('utf8');
    const parsed = StateShape.safeParse(JSON.parse(json));
    if (!parsed.success) return { ok: false };
    return { ok: true, state: parsed.data as SandboxState };
  } catch {
    return { ok: false };
  }
}
