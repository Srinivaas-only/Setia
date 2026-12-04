/**
 * lib/ai/catalogue.ts — catalogue rendering + alias normaliser + prematch
 * (TECH §6.3).
 *
 * norm(s): lowercase → NFKD strip diacritics → punctuation → space →
 * BM+EN number words → k suffix → collapse spaces → workspace synonyms.
 *
 * prematch: slide 1–5-token windows over norm(transcript); score = 1.0 on
 * exact alias match, else max(tokenSetJaccard, trigramSimilarity); keep
 * non-overlapping greedy by score, max 20, threshold alias_prematch_min
 * (0.5 default).
 *
 * Money rule reminder: no money handled here.
 */

import type { Catalogue } from '../engine/types';
import type { Prematch } from '../domain/jobspec';

// ---------------------------------------------------------------- norm

const NUMBER_WORDS: Record<string, string> = {
  satu: '1', dua: '2', tiga: '3', empat: '4', lima: '5', enam: '6', tujuh: '7',
  lapan: '8', sembilan: '9', sepuluh: '10', sebelas: '11', 'dua belas': '12',
  'dua puluh': '20', ratus: '100', ribu: '1000',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13',
  fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', hundred: '100', thousand: '1000',
};

const MULTI_WORD_NUMBERS = Object.keys(NUMBER_WORDS)
  .filter((k) => k.includes(' '))
  .sort((a, b) => b.length - a.length);

/** Normalise a string for alias matching. `hints` are "a = b" synonym lines. */
export function norm(s: string, hints: string[] = []): string {
  let t = s.toLowerCase();
  t = t.normalize('NFKD').replace(/[̀-ͯ]/g, ''); // strip diacritics
  t = t.replace(/[^a-z0-9.\s]/g, ' ');
  // k suffix: 1.5k → 1500 (k → 000, keep digits/dot)
  t = t.replace(/(\d(?:\.\d+)?)k\b/g, (_m, num: string) =>
    String(Math.round(Number(num) * 1000)));
  // multi-word numbers first ("dua belas" before "dua")
  for (const w of MULTI_WORD_NUMBERS) t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), NUMBER_WORDS[w]!);
  t = t.replace(/[a-z]+/g, (w) => (NUMBER_WORDS[w] ? NUMBER_WORDS[w]! : w));
  t = t.replace(/\s+/g, ' ').trim();
  // workspace synonyms ("a = b")
  for (const hint of hints) {
    const m = /^\s*([^=]+?)\s*=\s*([^=]+?)\s*$/.exec(hint);
    if (m) t = t.replace(new RegExp(`\\b${escapeRe(m[1]!.toLowerCase())}\\b`, 'g'), m[2]!.toLowerCase());
  }
  return t.replace(/\s+/g, ' ').trim();
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- similarity

function tokenSetJaccard(a: string, b: string): number {
  const sa = new Set(a.split(' '));
  const sb = new Set(b.split(' '));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

function trigrams(s: string): Set<string> {
  const t = ` ${s} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
  return out;
}

function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const g of ta) if (tb.has(g)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

// ---------------------------------------------------------------- prematch

export function prematch(
  transcript: string,
  catalogue: Catalogue,
  hints: string[] = [],
  threshold = 0.5,
): Prematch[] {
  const text = norm(transcript, hints);
  const tokens = text.split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  // aliases (plus names) per code, normalised
  const aliasIndex: { code: string; alias: string; normAlias: string }[] = [];
  for (const item of Object.values(catalogue.items)) {
    for (const a of [item.name, ...item.aliases]) {
      aliasIndex.push({ code: item.code, alias: a, normAlias: norm(a, hints) });
    }
  }

  type Candidate = Prematch & { startTok: number; endTok: number };
  const candidates: Candidate[] = [];

  for (let start = 0; start < tokens.length; start++) {
    for (let len = 1; len <= 5 && start + len <= tokens.length; len++) {
      const window = tokens.slice(start, start + len).join(' ');
      const [spanStart, spanEnd] = spanOfTokens(text, tokens, start, len);
      for (const { code, alias, normAlias } of aliasIndex) {
        let score: number;
        if (window === normAlias) {
          score = 1.0;
        } else {
          score = Math.max(tokenSetJaccard(window, normAlias), trigramSimilarity(window, normAlias));
        }
        if (score >= threshold) {
          candidates.push({
            phrase: window,
            code,
            alias,
            score: Math.round(score * 1000) / 1000,
            span: [spanStart, spanEnd],
            startTok: start,
            endTok: start + len,
          });
        }
      }
    }
  }

  // greedy by score desc, keep non-overlapping (token ranges), max 20
  candidates.sort((a, b) => b.score - a.score || a.startTok - b.startTok);
  const kept: Candidate[] = [];
  for (const c of candidates) {
    if (kept.length >= 20) break;
    const overlaps = kept.some((k) => c.startTok < k.endTok && k.startTok < c.endTok);
    if (!overlaps) kept.push(c);
  }
  // stable order by position
  kept.sort((a, b) => a.startTok - b.startTok);
  return kept.map(({ phrase, code, alias, score, span }) => ({ phrase, code, alias, score, span }));
}

/** Char offsets for tokens [start, start+len) in the normalised text. */
function spanOfTokens(text: string, tokens: string[], start: number, len: number): [number, number] {
  let pos = 0;
  for (let i = 0; i < start; i++) pos += tokens[i]!.length + 1;
  const phrase = tokens.slice(start, start + len).join(' ');
  const spanStart = pos;
  return [spanStart, spanStart + phrase.length];
}

// ---------------------------------------------------------------- render

/** One line per item: CODE | name | unit | aliases (TECH §6.3 format). */
export function renderCatalogue(catalogue: Catalogue): string {
  const lines: string[] = [];
  const items = Object.values(catalogue.items).sort((a, b) => a.sort_order - b.sort_order);
  for (const item of items) {
    const unit = itemUnit(item);
    const aliasPart = item.aliases.length > 0 ? item.aliases.join('; ') : item.name;
    lines.push(`${item.code} | ${item.name} | ${unit} | ${aliasPart}`);
  }
  return lines.join('\n');
}

function itemUnit(item: Catalogue['items'][string]): string {
  const parts: string[] = [item.unit_type, item.unit_label];
  if (item.tiers.length > 0) {
    parts.push(`tiered by ${item.tier_basis}`);
  }
  if (item.presets.length > 0) {
    parts.push(`presets: ${item.presets.map((p) => p.label.replace('×', 'x')).join('; ')}`);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
