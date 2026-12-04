/**
 * components/console/SettingsEditor.tsx — brand, tone, Telegram link,
 * members, baseline, System card, Danger zone (TECH §8.8, B58). Workspace
 * updates via the browser Supabase client (RLS: owner). Emails masked
 * `a***@…` (privacy §8.8). Telegram code via the existing route. Danger
 * zone: typed slug → DELETE /api/workspaces/:id.
 */

'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { QrCode, Trash2 } from 'lucide-react';
import type { WorkspaceView, MemberView, RunView } from '@/app/console/settings/page';

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '(hidden)';
  return `${local?.[0] ?? '*'}***@${domain}`;
}

export function SettingsEditor({ ws, members, runs }: { ws: WorkspaceView; members: MemberView[]; runs: RunView[] }): React.ReactElement {
  const router = useRouter();
  const supabase: SupabaseClient = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321',
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_placeholder',
      ),
    [],
  );

  const brand = (ws.brand ?? {}) as Record<string, string | undefined>;
  const tone = (ws.tone ?? {}) as Record<string, unknown>;
  const config = (ws.config ?? {}) as Record<string, unknown>;

  const [name, setName] = useState(ws.name);
  const [addressLine, setAddressLine] = useState(brand.address_line ?? '');
  const [footerNote, setFooterNote] = useState(brand.footer_note ?? '');
  const [signOff, setSignOff] = useState((tone.sign_off as string) ?? '');
  const [baseline, setBaseline] = useState(String((config.baseline as number | null) ?? ''));
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tgCode, setTgCode] = useState<{ code: string; deep_link: string; expires_at: string } | null>(null);
  const [dangerSlug, setDangerSlug] = useState('');

  async function saveCard(kind: 'brand' | 'tone' | 'config' | 'name'): Promise<void> {
    setBusy(kind);
    setError(null);
    setSaved(null);
    try {
      if (kind === 'name') {
        const { error: err } = await supabase.from('workspaces').update({ name }).eq('id', ws.id);
        if (err) throw new Error(err.message);
      } else {
        const next =
          kind === 'brand'
            ? { ...brand, address_line: addressLine, footer_note: footerNote }
            : kind === 'tone'
              ? { ...tone, sign_off: signOff }
              : { ...config, baseline: baseline.trim() === '' ? null : Number(baseline) };
        const { error: err } = await supabase.from('workspaces').update({ [kind]: next }).eq('id', ws.id);
        if (err) throw new Error(err.message);
      }
      setSaved(kind);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function genTelegramCode(): Promise<void> {
    setBusy('telegram');
    setError(null);
    try {
      const res = await fetch(`/api/workspaces/${ws.id}/telegram-code`, { method: 'POST' });
      const body = (await res.json()) as { code?: string; deep_link?: string; expires_at?: string; error?: { message?: string } };
      if (!res.ok || body.error) {
        setError(body.error?.message ?? `Failed (${res.status})`);
        return;
      }
      setTgCode({ code: body.code ?? '', deep_link: body.deep_link ?? '', expires_at: body.expires_at ?? '' });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function deleteWorkspace(): Promise<void> {
    setBusy('danger');
    setError(null);
    try {
      const res = await fetch(`/api/workspaces/${ws.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm_slug: dangerSlug }),
      });
      if (res.status === 204) {
        router.push('/login');
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? `Failed (${res.status})`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Workspace name */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">Workspace</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            type="text"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
            aria-label="Workspace name"
          />
          <button
            type="button"
            disabled={busy === 'name' || name.trim().length === 0}
            onClick={() => void saveCard('name')}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            Save
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">slug: {ws.slug}</p>
      </section>

      {/* Brand */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">Brand (quote page + PDF)</h2>
        <div className="mt-2 space-y-2">
          <label className="block text-sm">
            <span className="text-slate-600">Address line</span>
            <input type="text" value={addressLine} maxLength={120} onChange={(e) => setAddressLine(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
          </label>
          <label className="block text-sm">
            <span className="text-slate-600">Footer note</span>
            <input type="text" value={footerNote} maxLength={160} onChange={(e) => setFooterNote(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
          </label>
          <button
            type="button"
            disabled={busy === 'brand'}
            onClick={() => void saveCard('brand')}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            Save brand
          </button>
        </div>
      </section>

      {/* Tone */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">Tone</h2>
        <label className="mt-2 block text-sm">
          <span className="text-slate-600">Sign-off</span>
          <input type="text" value={signOff} maxLength={120} onChange={(e) => setSignOff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
        </label>
        <button
          type="button"
          disabled={busy === 'tone'}
          onClick={() => void saveCard('tone')}
          className="mt-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          Save tone
        </button>
      </section>

      {/* Telegram link */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <QrCode className="h-4 w-4 text-slate-400" aria-hidden />
          Telegram link
        </h2>
        <button
          type="button"
          disabled={busy === 'telegram'}
          onClick={() => void genTelegramCode()}
          className="mt-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          Generate code
        </button>
        {tgCode ? (
          <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
            <p className="font-mono text-lg tracking-widest text-slate-900">{tgCode.code}</p>
            <a href={tgCode.deep_link} className="mt-1 block break-all text-blue-600 hover:underline">
              {tgCode.deep_link}
            </a>
            <p className="mt-1 text-xs text-slate-500">Expires {new Date(tgCode.expires_at).toLocaleString()}</p>
          </div>
        ) : null}
      </section>

      {/* Members */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">Members</h2>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {members.map((m) => (
              <tr key={m.email} className="border-b border-slate-100 last:border-0">
                <td className="py-1.5 text-slate-700">{maskEmail(m.email)}</td>
                <td className="py-1.5 text-slate-500">{m.role}</td>
                <td className="py-1.5 text-right">
                  {m.is_team ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">team</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Baseline + System */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">/bukti baseline</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input
            type="text"
            inputMode="numeric"
            value={baseline}
            placeholder="minutes"
            onChange={(e) => setBaseline(e.target.value.replace(/[^0-9]/g, ''))}
            className="w-28 rounded-lg border border-slate-200 px-3 py-2.5 text-right tabular-nums"
          />
          <span className="text-slate-400">min</span>
          <button
            type="button"
            disabled={busy === 'config'}
            onClick={() => void saveCard('config')}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            Save baseline
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">System — last {runs.length} runs</h2>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 last:border-0">
                <td className="py-1.5 font-mono text-xs text-slate-500">{r.id.slice(0, 8)}</td>
                <td className="py-1.5 text-slate-600">{r.status}</td>
                <td className="py-1.5 text-right text-xs text-slate-400">{new Date(r.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {runs.length === 0 ? <p className="mt-2 text-sm text-slate-500">No runs yet.</p> : null}
      </section>

      {/* Danger zone */}
      <section className="rounded-xl border border-red-200 bg-red-50 p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-red-800">
          <Trash2 className="h-4 w-4" aria-hidden />
          Danger zone
        </h2>
        <p className="mt-1 text-sm text-red-700">
          Deletes the workspace and every job, version, transcript and file. Type <span className="font-mono">{ws.slug}</span> to confirm.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            type="text"
            value={dangerSlug}
            placeholder={ws.slug}
            onChange={(e) => setDangerSlug(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-red-300 bg-white px-3 py-2.5 font-mono text-sm"
            aria-label="Type the workspace slug to confirm deletion"
          />
          <button
            type="button"
            disabled={busy === 'danger' || dangerSlug !== ws.slug}
            onClick={() => void deleteWorkspace()}
            className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            Delete workspace
          </button>
        </div>
      </section>

      {saved ? <p className="text-sm text-emerald-700">Saved ({saved}).</p> : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
