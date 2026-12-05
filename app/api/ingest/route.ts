/**
 * POST /api/ingest (owner, web) — TECH §7.2, B39.
 * multipart/form-data: workspace_id, mode (new|change|auto), job_id?, and
 * either audio (File) or text (≤ 4,000).
 * → 202 { run_id, inbound_message_id, stream_url }
 * Errors: 413 AUDIO_TOO_LARGE, 415 ASR_UNSUPPORTED_AUDIO, 409 OPEN_QUESTION,
 * 429 RATE_LIMITED (60/h/workspace), 401/403 via auth.
 *
 * Money rule reminder: no money handled here.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope, detectAudioMime } from '@/lib/api/envelope';
import { redact } from '@/lib/privacy/redact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB via this route (Vercel 4.5 MB body limit)
const MAX_TEXT_CHARS = 4_000;

const Body = z.object({
  workspace_id: z.string().uuid(),
  mode: z.enum(['new', 'change', 'auto']),
  job_id: z.string().uuid().optional(),
  audio: z.instanceof(File).optional(),
  text: z.string().max(MAX_TEXT_CHARS).optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const form = await request.formData();
    const raw = {
      workspace_id: String(form.get('workspace_id') ?? ''),
      mode: String(form.get('mode') ?? 'auto'),
      job_id: form.get('job_id') ? String(form.get('job_id')) : undefined,
      audio: form.get('audio') instanceof File && (form.get('audio') as File).size > 0 ? (form.get('audio') as File) : undefined,
      text: form.get('text') ? String(form.get('text')) : undefined,
    };
    const parsed = Body.safeParse(raw);
    if (!parsed.success) {
      return errorResponse(400, 'BAD_REQUEST', 'Invalid input.', 'Input tidak sah.');
    }
    const body = parsed.data;

    // auth: member of the workspace (any role may ingest)
    await assertMember(body.workspace_id);

    // exactly one of audio / text
    if ((body.audio ? 1 : 0) + (body.text ? 1 : 0) !== 1) {
      return errorResponse(400, 'BAD_REQUEST', 'Provide either audio or text, not both/neither.');
    }

    let normMime: string | null = null;
    let audioBytes: Uint8Array | null = null;
    if (body.audio) {
      // size + magic bytes (TECH §11.1)
      if (body.audio.size > MAX_AUDIO_BYTES) {
        return errorResponse(413, 'AUDIO_TOO_LARGE', 'Audio too large (4 MB limit through this route).', 'Audio terlalu besar (had 4 MB).');
      }
      const buf = new Uint8Array(await body.audio.arrayBuffer());
      audioBytes = buf;
      const detected = detectAudioMime(buf);
      const declared = body.audio.type || detected || '';
      // normalise .opus documents to audio/ogg (§6.1)
      normMime =
        declared === 'audio/opus' || body.audio.name?.toLowerCase().endsWith('.opus')
          ? 'audio/ogg'
          : declared;
      if (!detected && !normMime.startsWith('audio/')) {
        return errorResponse(415, 'ASR_UNSUPPORTED_AUDIO', 'Audio format not supported.', 'Format audio tidak disokong.');
      }
    }

    const db = getAdminClient();

    // OPEN_QUESTION: answer the open question first (change mode with an open question)
    if (body.mode === 'change' && body.job_id) {
      const { data: openQ } = await db
        .from('questions')
        .select('id')
        .eq('workspace_id', body.workspace_id)
        .eq('job_id', body.job_id)
        .eq('status', 'open')
        .maybeSingle();
      if (openQ) {
        return errorResponse(409, 'OPEN_QUESTION', 'Answer the open question first.', 'Jawab soalan terbuka dahulu.');
      }
    }

    // rate limit: ws:{id} 60/h via rl_hit (TECH §11.4)
    const { data: rlOk } = await db.rpc('rl_hit', { p_key: `ws:${body.workspace_id}`, p_window_seconds: 3600, p_limit: 60 });
    if (rlOk === false) {
      return errorResponse(429, 'RATE_LIMITED', 'Too many runs — wait a bit.', 'Terlalu banyak — tunggu sekejap.', 600);
    }

    // inbound_messages row (transcript_redacted — ONLY redacted text is stored)
    const { data: inbound, error: inboundErr } = await db
      .from('inbound_messages')
      .insert({
        workspace_id: body.workspace_id,
        ...(body.job_id ? { job_id: body.job_id } : {}),
        channel: 'web',
        kind: body.audio ? 'voice' : 'text',
        ...(body.audio && normMime ? { audio_mime: normMime } : {}),
        ...(body.text ? { transcript_redacted: redact(body.text) } : {}),
      })
      .select('id')
      .single();
    if (inboundErr || !inbound) {
      return errorResponse(500, 'INTERNAL', 'Could not save the note.', 'Tidak dapat simpan nota.');
    }

    // raw audio waits in the private temp bucket until the run transcribes it
    if (audioBytes) {
      const path = `${body.workspace_id}/${inbound.id}`;
      const up = await db.storage.from('audio-temp').upload(path, audioBytes, { contentType: normMime ?? 'audio/ogg' });
      const saved = up.error ? up : await db.from('inbound_messages').update({ audio_path: path }).eq('id', inbound.id);
      if (saved.error) {
        return errorResponse(500, 'INTERNAL', 'Could not save the audio.', 'Tidak dapat simpan audio.');
      }
    }

    // pipeline_runs row (queued; the stream route claims it)
    const runKind = body.mode === 'new' ? 'new_job' : body.mode === 'change' ? 'change' : 'auto';
    const { data: run, error: runErr } = await db
      .from('pipeline_runs')
      .insert({
        workspace_id: body.workspace_id,
        inbound_message_id: inbound.id,
        ...(body.job_id ? { job_id: body.job_id } : {}),
        kind: runKind,
        status: 'queued',
      })
      .select('id')
      .single();
    if (runErr || !run) {
      return errorResponse(500, 'INTERNAL', 'Could not create the run.', 'Tidak dapat cipta run.');
    }

    return NextResponse.json(
      {
        run_id: run.id,
        inbound_message_id: inbound.id,
        stream_url: `/api/runs/${run.id}/stream`,
      },
      { status: 202, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/ingest');
  }
}
