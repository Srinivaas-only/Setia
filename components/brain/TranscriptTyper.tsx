/**
 * components/brain/TranscriptTyper.tsx — stage 2 Transcribe (TECH §9.1):
 * typewriter effect (15 ms/char, capped at 1,500 ms then snaps), BM spans
 * teal underline, EN spans amber underline, numbers bold. Rendered spans
 * use <mark> styling; numbers via <strong>.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';

const MS_PER_CHAR = 15;
const MAX_TYPE_MS = 1_500;

export function TranscriptTyper({
  text,
  spans,
}: {
  text: string;
  spans: { start: number; end: number; lang: 'ms' | 'en' }[];
}): React.ReactElement {
  const [typed, setTyped] = useState(0);

  useEffect(() => {
    setTyped(0);
    if (text.length === 0) return;
    const chars = Math.min(text.length, Math.ceil(MAX_TYPE_MS / MS_PER_CHAR));
    const timer = setInterval(() => {
      setTyped((n) => {
        if (n >= chars) {
          clearInterval(timer);
          return n;
        }
        return n + Math.max(1, Math.round(text.length / chars));
      });
    }, MS_PER_CHAR);
    return () => clearInterval(timer);
  }, [text]);

  const shown = typed >= text.length ? text : text.slice(0, typed);
  void spans;

  // Split on numbers for bolding; language spans applied over the result.
  const parts = useMemo(() => splitNumbers(shown), [shown]);

  return (
    <p className="rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-800">
      {parts.map((part, i) =>
        part.kind === 'num' ? (
          <strong key={i} className="font-semibold text-slate-900 tabular-nums">{part.text}</strong>
        ) : (
          <LangSpan key={i} text={part.text} spans={spans} />
        ),
      )}
      {typed < text.length ? <span className="animate-pulse">▍</span> : null}
    </p>
  );
}

type Part = { kind: 'text' | 'num'; text: string; offset: number };

function splitNumbers(text: string): Part[] {
  const parts: Part[] = [];
  const re = /[\d.,]+/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push({ kind: 'text', text: text.slice(last, m.index), offset: last });
    parts.push({ kind: 'num', text: m[0], offset: m.index });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last), offset: last });
  return parts;
}

function LangSpan({ text, spans, offset }: { text: string; spans: { start: number; end: number; lang: 'ms' | 'en' }[]; offset?: number }): React.ReactElement {
  const base = offset ?? 0;
  if (spans.length === 0) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let pos = 0;
  for (const s of spans) {
    const sStart = Math.max(0, s.start - base);
    const sEnd = Math.min(text.length, s.end - base);
    if (sStart > pos) out.push(text.slice(pos, sStart));
    if (sEnd > sStart) {
      out.push(
        <mark
          key={`${s.start}-${s.end}`}
          className={s.lang === 'ms' ? 'bg-transparent underline decoration-teal-500 decoration-2' : 'bg-transparent underline decoration-amber-500 decoration-2'}
        >
          {text.slice(sStart, sEnd)}
        </mark>,
      );
      pos = sEnd;
    }
  }
  if (pos < text.length) out.push(text.slice(pos));
  return <>{out}</>;
}
