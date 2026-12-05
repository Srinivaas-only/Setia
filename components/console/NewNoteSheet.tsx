/**
 * components/console/NewNoteSheet.tsx — record / upload / paste text →
 * POST /api/ingest (TECH §8.3, B46; live brain view B49). On 202, the sheet
 * switches to a live BrainView driven by the SSE stream (fetch +
 * eventsource-parser via useRunStream); the question/draft-ready outcomes
 * offer navigation to the job.
 */

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Recorder } from '@/components/sandbox/Recorder';
import { BrainView } from '@/components/brain/BrainView';
import { useRunStream } from '@/lib/brain/useRunStream';

export type NewNoteSheetProps = {
  workspaceId: string;
};

type Mode = 'closed' | 'record' | 'upload' | 'text' | 'brain';

const BRAINT = {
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

function LiveBrain({ streamUrl }: { streamUrl: string }): React.ReactElement {
  const { events, done, error } = useRunStream(streamUrl);
  const jobId = events.flatMap((e) => (e.type === 'run.done' && e.job_id ? [e.job_id] : []))[0];
  return (
    <div className="space-y-3">
      <BrainView events={events} strings={BRAINT} />
      {(done && !error) || jobId ? (
        <a
          href={jobId ? `/console/jobs/${jobId}` : '/console'}
          className="block rounded-lg bg-slate-900 px-4 py-3 text-center text-sm font-medium text-white hover:bg-slate-800"
        >
          {jobId ? 'Open quote' : 'Done'}
        </a>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}

export function NewNoteSheet({ workspaceId }: NewNoteSheetProps): React.ReactElement {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('closed');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);

  async function ingest(formData: FormData): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ingest', { method: 'POST', body: formData });
      const body = (await res.json()) as { run_id?: string; stream_url?: string; error?: { message?: string } };
      if (!res.ok) {
        setError(body.error?.message ?? `Failed (${res.status})`);
        return;
      }
      // live brain view (B49): stream the run inside the sheet
      if (body.stream_url) {
        setStreamUrl(body.stream_url);
        setMode('brain');
        router.refresh();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitText(): Promise<void> {
    const fd = new FormData();
    fd.set('workspace_id', workspaceId);
    fd.set('mode', 'new');
    fd.set('text', text);
    await ingest(fd);
  }

  async function submitAudio(blob: Blob, mime: string): Promise<void> {
    const fd = new FormData();
    fd.set('workspace_id', workspaceId);
    fd.set('mode', 'new');
    fd.set('audio', blob, `note.${mime.includes('webm') ? 'webm' : 'm4a'}`);
    await ingest(fd);
  }

  if (mode === 'closed') {
    return (
      <button
        type="button"
        onClick={() => setMode('record')}
        className="fixed bottom-6 right-6 rounded-full bg-slate-900 px-6 py-4 font-medium text-white shadow-lg hover:bg-slate-800"
      >
        + New note
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 md:items-center">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">New note</h2>
          <button type="button" onClick={() => setMode('closed')} className="text-slate-400 hover:text-slate-600">
            ✕
          </button>
        </div>

        {mode === 'brain' && streamUrl ? <LiveBrain streamUrl={streamUrl} /> : null}

        {mode !== 'brain' ? (
        <>
        <div className="mb-4 flex gap-2 text-sm">
          {(['record', 'upload', 'text'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-full px-4 py-1.5 ${mode === m ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
            >
              {m === 'record' ? 'Record' : m === 'upload' ? 'Upload' : 'Type instead'}
            </button>
          ))}
        </div>

        {mode === 'record' ? <Recorder maxSeconds={300} onRecorded={(blob, mime) => void submitAudio(blob, mime)} /> : null}

        {mode === 'upload' ? (
          <input
            type="file"
            accept="audio/*,.opus,.ogg,.m4a,.mp3,.wav,.webm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void submitAudio(file, file.type || 'audio/ogg');
            }}
            className="w-full rounded-lg border p-3 text-sm"
          />
        ) : null}

        {mode === 'text' ? (
          <div className="space-y-3">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              maxLength={4000}
              placeholder="Paste or type the client's message…"
              className="w-full rounded-lg border p-3 text-sm"
            />
            <button
              type="button"
              disabled={busy || text.trim().length === 0}
              onClick={() => void submitText()}
              className="w-full rounded-lg bg-slate-900 px-4 py-3 font-medium text-white disabled:opacity-50"
            >
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        ) : null}

        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        {busy ? <p className="mt-3 text-sm text-slate-500">Processing…</p> : null}
        </>
        ) : null}
      </div>
    </div>
  );
}
