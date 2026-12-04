/**
 * components/quote/AcceptButton.tsx — client "Accept quotation vN" button
 * (TECH §8.9, B76). POSTs { version } to /api/q/:token/accept, then shows
 * "Accepted on …" state. Demo-preview accepts stay client-side only.
 */

'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';

export type AcceptButtonStrings = {
  accept: string;
  accepting: string;
  acceptedOn: string;
};

export function AcceptButton({ token, version, acceptedAt, strings }: {
  token: string;
  version: number;
  acceptedAt: string | null;
  strings: AcceptButtonStrings;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState<string | null>(acceptedAt);
  const [error, setError] = useState<string | null>(null);

  if (accepted) {
    return (
      <div className="flex min-h-11 items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 text-sm font-medium text-emerald-800">
        <Check className="h-4 w-4" aria-hidden />
        {strings.acceptedOn} {new Date(accepted).toLocaleDateString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })}
      </div>
    );
  }

  const click = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/q/${token}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? 'Failed.');
        return;
      }
      const body = (await res.json()) as { accepted_at: string };
      setAccepted(body.accepted_at);
    } catch {
      setError('Failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => void click()}
        className="min-h-11 w-full rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
      >
        {busy ? strings.accepting : `${strings.accept} v${version}`}
      </button>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
