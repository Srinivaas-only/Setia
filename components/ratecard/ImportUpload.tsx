/**
 * components/ratecard/ImportUpload.tsx — CSV / photo upload / paste entry
 * point (TECH §7.11/§8.6, B78/B79). Photos are downsized IN THE BROWSER
 * to ≤ 2,000 px and ≤ 2 MB (Vercel body cap 4.5 MB; server re-checks
 * 4 MB) before upload. POSTs multipart or { text } to
 * /api/workspaces/:id/ratecard/import, then redirects to the review page.
 */

'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileUp } from 'lucide-react';
import type { Dict } from '@/lib/i18n';

const MAX_DIM = 2_000;
const MAX_BYTES = 2_000_000;

/** Downscale an image file in the browser (≤ 2,000 px, ≤ 2 MB, JPEG). */
async function downscaleImage(file: File): Promise<File> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png' && file.type !== 'image/webp') return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  try {
    const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const toBlob = (quality: number): Promise<Blob | null> =>
      new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
    let q = 0.9;
    let blob = await toBlob(q);
    while (blob && blob.size > MAX_BYTES && q > 0.4) {
      q -= 0.15;
      blob = await toBlob(q);
    }
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

export function ImportUpload({ workspaceId, strings }: {
  workspaceId: string;
  strings: Dict['ratecardImport'];
}): React.ReactElement {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [hasFile, setHasFile] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const picked = fileRef.current?.files?.[0];
      let res: Response;
      if (picked) {
        const file = await downscaleImage(picked);
        const fd = new FormData();
        fd.set('file', file);
        res = await fetch(`/api/workspaces/${workspaceId}/ratecard/import`, { method: 'POST', body: fd });
      } else {
        res = await fetch(`/api/workspaces/${workspaceId}/ratecard/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
      }
      const body = (await res.json().catch(() => null)) as { import_id?: string; error?: { message?: string } } | null;
      if (!res.ok || !body?.import_id) {
        setError(body?.error?.message ?? strings.error);
        return;
      }
      router.push(`/console/ratecard/import/${body.import_id}`);
    } catch {
      setError(strings.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">{strings.title}</h2>
      <p className="mb-3 text-xs text-slate-500">{strings.subtitle}</p>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv,image/jpeg,image/png,image/webp"
        className="mb-3 w-full text-sm"
        aria-label={strings.upload}
        onChange={() => setHasFile(true)}
      />
      <p className="mb-1 text-xs font-medium text-slate-600">{strings.orPaste}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder={strings.pastePlaceholder}
        className="mb-3 w-full rounded-lg border border-slate-300 p-2 text-xs"
      />
      <button
        type="button"
        disabled={busy || (!hasFile && text.trim().length === 0)}
        onClick={() => void go()}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        <FileUp className="h-4 w-4" aria-hidden /> {busy ? strings.importing : strings.startImport}
      </button>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
