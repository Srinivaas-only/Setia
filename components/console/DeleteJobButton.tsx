/**
 * components/console/DeleteJobButton.tsx — job header menu "Delete job"
 * (TECH §7.12, B58). Typed confirmation (job short id), then
 * DELETE /api/jobs/:id → 204 → navigate back to the inbox.
 */

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';

export function DeleteJobButton({
  jobId,
  jobTitle,
  confirmLabel,
  cancelLabel,
  deleteLabel,
}: {
  jobId: string;
  jobTitle: string;
  confirmLabel: string;
  cancelLabel: string;
  deleteLabel: string;
}): React.ReactElement {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shortId = jobId.slice(0, 8);

  async function remove(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${jobId}`, { method: 'DELETE' });
      if (res.status === 204) {
        router.push('/console');
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? `Failed (${res.status})`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={deleteLabel}
        className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
      >
        <Trash2 className="h-4 w-4" aria-hidden />
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-slate-900">{deleteLabel}</h2>
        <p className="mt-2 text-sm text-slate-600">
          {jobTitle} — type <span className="font-mono font-medium">{shortId}</span> to confirm. This removes its versions, transcript and PDF.
        </p>
        <input
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={shortId}
          className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-sm"
          aria-label={confirmLabel}
        />
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={typed !== shortId || busy}
            onClick={() => void remove()}
            className="flex-1 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleteLabel}
          </button>
        </div>
        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      </div>
    </div>
  );
}
