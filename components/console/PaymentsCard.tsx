/**
 * components/console/PaymentsCard.tsx — record deposit / balance / other
 * (TECH §7.8, §8.3, B47). RM text input parsed to integer sen ONCE via
 * parseRMInput (engine money helper) — no float math. Shows outstanding
 * deposit + payment history. Money right-aligned tabular numerals.
 */

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatRM, parseRMInput } from '@/lib/engine/money';

export type PaymentsCardStrings = {
  title: string;
  record: string;
  amount: string;
  kind: { deposit: string; balance: string; other: string };
  receivedOn: string;
  note: string;
  outstanding: string;
  invalid: string;
  none: string;
  date: string;
  paid: string;
};

export type PaymentsCardProps = {
  jobId: string;
  payments: { amount_sen: number; kind: string; received_on: string }[];
  totals: { depositRequiredSen: number; amountPaidSen: number; balanceDueSen: number; depositOutstandingSen: number };
  strings: PaymentsCardStrings;
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PaymentsCard({ jobId, payments, totals, strings }: PaymentsCardProps): React.ReactElement {
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'deposit' | 'balance' | 'other'>('deposit');
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function record(): Promise<void> {
    const amountSen = parseRMInput(amount);
    if (amountSen === null || amountSen <= 0) {
      setError(strings.invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${jobId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount_sen: amountSen,
          kind,
          received_on: receivedOn,
          ...(note.trim() ? { note: note.trim().slice(0, 140) } : {}),
        }),
      });
      const body = (await res.json()) as { error?: { message?: string } };
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Failed (${res.status})`);
        return;
      }
      setAmount('');
      setNote('');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-800">{strings.title}</h2>

      {totals.depositOutstandingSen > 0 ? (
        <p className="mt-1 text-sm text-slate-600">
          {strings.outstanding}: <span className="font-medium tabular-nums text-slate-900">{formatRM(totals.depositOutstandingSen)}</span>
        </p>
      ) : null}

      {payments.length > 0 ? (
        <table className="mt-2 w-full text-sm">
          <tbody>
            {payments.map((p, i) => (
              <tr key={`${p.received_on}-${i}`} className="border-b border-slate-100 last:border-0">
                <td className="py-1.5 text-slate-500">{p.received_on}</td>
                <td className="py-1.5 text-slate-600">{p.kind}</td>
                <td className="py-1.5 text-right tabular-nums font-medium text-slate-900">{formatRM(p.amount_sen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-2 text-sm text-slate-500">{strings.none}</p>
      )}

      <div className="mt-4 space-y-2">
        <div className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">{strings.amount}</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder={strings.amount}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-right tabular-nums text-sm"
            />
          </label>
          <label>
            <span className="sr-only">{strings.kind.deposit}</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'deposit' | 'balance' | 'other')}
              className="h-full rounded-lg border border-slate-200 px-2 text-sm"
            >
              <option value="deposit">{strings.kind.deposit}</option>
              <option value="balance">{strings.kind.balance}</option>
              <option value="other">{strings.kind.other}</option>
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">{strings.receivedOn}</span>
            <input
              type="date"
              value={receivedOn}
              onChange={(e) => setReceivedOn(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
            />
          </label>
          <label className="min-w-0 flex-1">
            <span className="sr-only">{strings.note}</span>
            <input
              type="text"
              maxLength={140}
              placeholder={strings.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void record()}
          className="w-full rounded-lg bg-slate-900 px-4 py-3 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {strings.record}
        </button>
      </div>

      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </section>
  );
}
