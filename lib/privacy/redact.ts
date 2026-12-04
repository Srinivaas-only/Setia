/**
 * lib/privacy/redact.ts — PII redaction (TECH §11.2).
 *
 * Applied to every transcript BEFORE it is stored, logged, or sent to the
 * extraction prompt; also to free-text answers and payment notes.
 * Patterns (spec-exact, order matters: IC/phone first, then account runs):
 *   - MY IC number                              → [IC]
 *   - MY mobile + landline                      → [PHONE]
 *   - Email                                     → [EMAIL]
 *   - Bank-account-like 10–16 digit runs        → [ACCOUNT]
 *   - 8+ consecutive spoken number words        → [NUMBER]
 *   - Honorific + name (BM/EN)                  → "$1 [name]"
 *
 * False-positive safe: dates, sizes (6m x 3.5m), RM amounts, pax counts,
 * ISO dates survive.
 *
 * Money rule reminder: no money handled here.
 */

// Order matters: account-runs must run AFTER IC/phone so their digits are
// already replaced.
const PATTERNS: { re: RegExp; replacement: string }[] = [
  // MY IC number: 6 digits [- or space] 2 [- or space] 4
  { re: /\b\d{6}[- ]?\d{2}[- ]?\d{4}\b/g, replacement: '[IC]' },
  // MY mobile: +6012…, 012…, with -/ separators
  { re: /(?:\+?6?0)1[0-9][- ]?\d{3,4}[- ]?\d{4}\b/g, replacement: '[PHONE]' },
  // landline: 03-…, 04 …, 05-9 prefixes
  { re: /\b0[3-9][- ]?\d{3,4}[- ]?\d{4}\b/g, replacement: '[PHONE]' },
  // Email
  { re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, replacement: '[EMAIL]' },
  // Bank-account-like (after IC/phone)
  { re: /\b\d{10,16}\b/g, replacement: '[ACCOUNT]' },
  // Spoken digits run: 8+ consecutive BM/EN number words
  {
    re: /\b(?:satu|dua|tiga|empat|lima|enam|tujuh|lapan|sembilan|sepuluh|sebelas|kosong|nol|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:\s+(?:satu|dua|tiga|empat|lima|enam|tujuh|lapan|sembilan|sepuluh|sebelas|kosong|nol|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)){7,}\b/gi,
    replacement: '[NUMBER]',
  },
  // Honorific + name (BM and EN), keeps the honorific word.
  // NOT case-insensitive: the name part must start uppercase (avoids eating
  // ordinary following words like "called"); honorifics get explicit case
  // variants instead.
  {
    re: /\b(Encik|En\.|ENCIK|Puan|PUAN|Pn\.|Cik|CIK|Tuan|TUAN|Dato'?|DATO|Datin|DATIN|Dato'|Mr\.?|MR\.?|Mrs\.?|MRS\.?|Ms\.?|MS\.?)\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)?/g,
    replacement: '$1 [name]',
  },
];

/** Redact PII from a transcript or free-text note. */
export function redact(text: string): string {
  let out = text;
  for (const { re, replacement } of PATTERNS) {
    out = out.replace(re, replacement);
  }
  // Clean artifacts: "[name] [name]" chains from a multi-word match leftover
  out = out.replace(/(\[name\])(\s+\[name\])+/g, '$1');
  // Space before punctuation introduced by replacements
  out = out.replace(/\s+([,.!?;:])/g, '$1');
  return out;
}

/** Redact a record's string fields in place (helper for structured payloads). */
export function redactFields<T extends Record<string, unknown>>(obj: T, fields: (keyof T)[]): T {
  for (const f of fields) {
    const v = obj[f];
    if (typeof v === 'string') obj[f] = redact(v) as T[keyof T];
  }
  return obj;
}
