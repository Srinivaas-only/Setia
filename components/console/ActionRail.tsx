/**
 * components/console/ActionRail.tsx — right rail / mobile bottom sheet
 * (TECH §8.3, B47): QuestionCard, Approve vN (disabled with reason; warn
 * overrides via "approve anyway" checkbox), after approval: Copy reply,
 * Download PDF, Copy client link; Add change (text); PaymentsCard mounts
 * below. Money right-aligned tabular numerals; no emoji; lucide icons.
 */

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, Download, Link2, Plus, Send, TriangleAlert } from 'lucide-react';
import type { Warning, MarginReport } from '@/lib/engine/types';
import { PaymentsCard } from './PaymentsCard';
import { MarginCard } from './MarginCard';

export type OpenQuestionDTO = {
  id: string;
  code: string;
  question: string;
  options: { id: string; label: string }[];
};

export type ActionRailStrings = {
  question: { title: string; freeText: string; answer: string; answering: string };
  action: {
    approve: string;
    approveVersion: string;
    cannotApprove: string;
    unpricedReason: string;
    openQuestionReason: string;
    approveAnyway: string;
    warnings: string;
    copyReply: string;
    downloadPdf: string;
    copyLink: string;
    noReplyYet: string;
    addChange: string;
    changePlaceholder: string;
    sendChange: string;
    changeBusy: string;
  };
  common: { copy: string; copied: string; retry: string };
};

export type ActionRailProps = {
  jobId: string;
  versionId: string | null;
  version: number;
  canApprove: boolean;
  unpricedCount: number;
  hasOpenQuestion: boolean;
  warnings: Warning[];
  openQuestion: OpenQuestionDTO | null;
  lang: 'en' | 'ms';
  approval: { replyDraft: string; pdfUrl: string | null; publicUrl: string | null } | null;
  payments: { amount_sen: number; kind: string; received_on: string }[];
  totals: { depositRequiredSen: number; amountPaidSen: number; balanceDueSen: number; depositOutstandingSen: number };
  strings: ActionRailStrings;
  stringsPayments: Parameters<typeof PaymentsCard>[0]['strings'];
  /** B81: margin guardrail card (warnings are non-blocking). */
  margin: MarginReport | null;
  stringsMargin: Parameters<typeof MarginCard>[0]['strings'];
};

type ApproveResponse = {
  approval_id?: string;
  reply_draft?: string;
  pdf_url?: string | null;
  public_url?: string | null;
  error?: { message?: string };
};

export function ActionRail(props: ActionRailProps): React.ReactElement {
  const router = useRouter();
  const { strings } = props;
  const [busy, setBusy] = useState<null | 'approve' | 'answer' | 'change'>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string | null>(props.approval?.replyDraft ?? null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(props.approval?.pdfUrl ?? null);
  const [publicUrl, setPublicUrl] = useState<string | null>(props.approval?.publicUrl ?? null);
  const [overrideWarn, setOverrideWarn] = useState(false);
  const [copied, setCopied] = useState<null | 'reply' | 'link'>(null);
  const [answerText, setAnswerText] = useState('');
  const [changeText, setChangeText] = useState('');

  const warnWarnings = props.warnings.filter((w) => w.severity === 'warn');
  const blockWarnings = props.warnings.filter((w) => w.severity === 'block');
  const approveDisabledReason =
    props.unpricedCount > 0
      ? strings.action.unpricedReason
      : props.hasOpenQuestion
        ? strings.action.openQuestionReason
        : blockWarnings.length > 0
          ? blockWarnings[0]!.message
          : null;
  const approvedAlready = props.approval !== null || (replyDraft !== null && pdfUrl !== undefined);

  async function approve(): Promise<void> {
    if (!props.versionId || approveDisabledReason) return;
    setBusy('approve');
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}/approve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          quote_version_id: props.versionId,
          ...(warnWarnings.length > 0 && overrideWarn ? { override_warnings: warnWarnings.map((w) => w.code) } : {}),
        }),
      });
      const body = (await res.json()) as ApproveResponse;
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Approve failed (${res.status})`);
        return;
      }
      setReplyDraft(body.reply_draft ?? '');
      setPdfUrl(body.pdf_url ?? null);
      setPublicUrl(body.public_url ?? null);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function answer(optionId: string | null): Promise<void> {
    if (!props.openQuestion) return;
    setBusy('answer');
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          optionId !== null
            ? { question_id: props.openQuestion.id, option_id: optionId }
            : { question_id: props.openQuestion.id, free_text: answerText },
        ),
      });
      const body = (await res.json()) as { error?: { message?: string } };
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Answer failed (${res.status})`);
        return;
      }
      setAnswerText('');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function sendChange(): Promise<void> {
    setBusy('change');
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}/change`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transcript: changeText }),
      });
      const body = (await res.json()) as { error?: { message?: string } };
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Change failed (${res.status})`);
        return;
      }
      setChangeText('');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string, which: 'reply' | 'link'): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Clipboard unavailable.');
    }
  }

  const lang = props.lang;
  const reasonFor = (w: Warning): string => (lang === 'ms' ? w.message_ms : w.message);

  return (
    <div className="space-y-4">
      {/* QuestionCard */}
      {props.openQuestion ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-900">{strings.question.title}</h2>
          <p className="mt-1 text-sm text-amber-900">{props.openQuestion.question}</p>
          <div className="mt-3 space-y-2">
            {props.openQuestion.options.filter((o) => o.id !== 'free').map((o) => (
              <button
                key={o.id}
                type="button"
                disabled={busy === 'answer'}
                onClick={() => void answer(o.id)}
                className="w-full rounded-lg border border-amber-300 bg-white px-4 py-3 text-left text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="text"
              value={answerText}
              maxLength={2000}
              placeholder={strings.question.freeText}
              onChange={(e) => setAnswerText(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2.5 text-sm"
            />
            <button
              type="button"
              disabled={busy === 'answer' || answerText.trim().length === 0}
              onClick={() => void answer(null)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden />
              {busy === 'answer' ? strings.question.answering : strings.question.answer}
            </button>
          </div>
        </section>
      ) : null}

      {/* Approve */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">
          {strings.action.approveVersion}
          {props.version}
        </h2>

        {approveDisabledReason ? (
          <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            {strings.action.cannotApprove} — {approveDisabledReason}
          </p>
        ) : null}

        {warnWarnings.length > 0 && !props.approval ? (
          <div className="mt-2">
            <p className="flex items-center gap-1 text-xs font-medium text-amber-700">
              <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
              {strings.action.warnings}
            </p>
            <ul className="mt-1 space-y-1 text-sm text-amber-800">
              {warnWarnings.map((w) => (
                <li key={w.code}>— {reasonFor(w)}</li>
              ))}
            </ul>
            <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={overrideWarn}
                onChange={(e) => setOverrideWarn(e.target.checked)}
                className="h-4 w-4"
              />
              {strings.action.approveAnyway}
            </label>
          </div>
        ) : null}

        {!approvedAlready ? (
          <button
            type="button"
            disabled={busy === 'approve' || approveDisabledReason !== null || (warnWarnings.length > 0 && !overrideWarn)}
            onClick={() => void approve()}
            className="mt-3 w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'approve' ? strings.action.changeBusy : strings.action.approve}
          </button>
        ) : (
          <div className="mt-3 space-y-2">
            {replyDraft ? (
              <button
                type="button"
                onClick={() => void copy(replyDraft, 'reply')}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
              >
                <span className="truncate">{strings.action.copyReply}</span>
                {copied === 'reply' ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4 text-slate-400" aria-hidden />}
              </button>
            ) : (
              <p className="text-sm text-slate-500">{strings.action.noReplyYet}</p>
            )}
            {pdfUrl ? (
              <a
                href={pdfUrl}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
              >
                <span>{strings.action.downloadPdf}</span>
                <Download className="h-4 w-4 text-slate-400" aria-hidden />
              </a>
            ) : null}
            {publicUrl ? (
              <button
                type="button"
                onClick={() => void copy(publicUrl, 'link')}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
              >
                <span className="truncate">{strings.action.copyLink}</span>
                {copied === 'link' ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Link2 className="h-4 w-4 text-slate-400" aria-hidden />}
              </button>
            ) : null}
          </div>
        )}
        {replyDraft ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs text-slate-500">{strings.action.copyReply}</summary>
            <p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{replyDraft}</p>
          </details>
        ) : null}
      </section>

      {/* Add change */}
      {!props.hasOpenQuestion ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="flex items-center gap-1 text-sm font-semibold text-slate-800">
            <Plus className="h-4 w-4 text-slate-400" aria-hidden />
            {strings.action.addChange}
          </h2>
          <div className="mt-2 space-y-2">
            <textarea
              rows={3}
              maxLength={4000}
              value={changeText}
              placeholder={strings.action.changePlaceholder}
              onChange={(e) => setChangeText(e.target.value)}
              className="w-full rounded-lg border border-slate-200 p-3 text-sm"
            />
            <button
              type="button"
              disabled={busy === 'change' || changeText.trim().length === 0}
              onClick={() => void sendChange()}
              className="w-full rounded-lg bg-slate-900 px-4 py-3 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy === 'change' ? strings.action.changeBusy : strings.action.sendChange}
            </button>
          </div>
        </section>
      ) : null}

      {/* Margin (B81 — non-blocking warnings) */}
      <MarginCard margin={props.margin} strings={props.stringsMargin} />

      {/* Payments */}
      <PaymentsCard jobId={props.jobId} payments={props.payments} totals={props.totals} strings={props.stringsPayments} />

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
