/**
 * POST /api/sandbox/answer — TECH §7.9, B61. Public, stateless.
 * Body { session_token, state_token, question_id, option_id | free_text }.
 * Decodes the HMAC state, runs the shared answerFlow with the MOCK provider
 * (samples and answers make ZERO ILMU calls), the engine re-prices, and the
 * route returns { state_token, result, question?, diff? }. One judge_sandbox
 * event per call; payload has no transcript.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { getAdminClient } from '@/lib/db/admin';
import { serverEnv } from '@/lib/env';
import { verifySessionToken, decodeSandboxState, encodeSandboxState } from '@/lib/pipeline/sandbox';
import { buildDemoContext, sandboxAnswer, sandboxEventPayload } from '@/lib/pipeline/sandbox-run';
import { mockProvider } from '@/lib/ai/mock';
import { inMemoryEmitter } from '@/lib/pipeline/emitter';
import { demoDapurWorkspace } from '@/scripts/seed-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z
  .object({
    session_token: z.string().min(10),
    state_token: z.string().min(10),
    question_id: z.string().min(1).max(64),
    option_id: z.string().max(64).optional(),
    free_text: z.string().min(1).max(2_000).optional(),
  })
  .refine((b) => (b.option_id ? 1 : 0) + (b.free_text ? 1 : 0) === 1, {
    message: 'exactly one of option_id / free_text',
  });

/** Demo-dapur slug derived from seed data (no vertical literals here). */
const DAPUR_SLUG = demoDapurWorkspace.slug;

export async function POST(request: Request): Promise<NextResponse> {
  const t0 = Date.now();
  let sid = '';
  try {
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }
    const body = parsed.data;

    const session = verifySessionToken(body.session_token, Date.now(), serverEnv().SANDBOX_SECRET);
    if (!session.ok) {
      return errorResponse(401, 'BAD_SESSION', 'Session expired — reload the page.', 'Sesi tamat — muat semula halaman.');
    }
    sid = session.sid;

    const decoded = decodeSandboxState(body.state_token, serverEnv().SANDBOX_SECRET);
    if (!decoded.ok) {
      return errorResponse(403, 'BAD_STATE', 'Session state invalid — restart the demo.', 'Keadaan sesi tidak sah — mula semula demo.');
    }
    const state = decoded.state;

    // company in the state token decides the demo workspace (not the body —
    // the state is the authority; nothing client-supplied can switch it)
    const ctx = buildDemoContext(state.company);
    const { emit } = inMemoryEmitter();

    const res = await sandboxAnswer(state, body.question_id, body, ctx, mockProvider, emit);
    if (!res.ok) {
      return errorResponse(422, 'ANSWER_FAILED', res.detail, 'Jawapan gagal diproses.');
    }

    // one judge_sandbox event (payload: no transcript)
    const db = getAdminClient();
    const wsId = state.company === DAPUR_SLUG ? serverEnv().DEMO_DAPUR_WORKSPACE_ID : serverEnv().DEMO_AV_WORKSPACE_ID;
    if (wsId) {
      await db.from('events').insert({
        workspace_id: wsId,
        job_id: null,
        type: 'sandbox.answer',
        source: 'judge_sandbox',
        payload: sandboxEventPayload(sid, 'answer', null, Date.now() - t0),
      });
    }

    return NextResponse.json(
      {
        state_token: encodeSandboxState(res.state, serverEnv().SANDBOX_SECRET),
        result: res.result,
        ...(res.question ? { question: res.question } : {}),
        ...(res.diff ? { diff: res.diff } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/sandbox/answer');
  }
}
