/**
 * tests/security/security-pass.test.ts — B73 (TECH §11, PRD §6.5/6.6,
 * NFR-13). Static security checks runnable in CI without a live backend:
 *  - no secret patterns in the working tree (gitleaks-equivalent greps)
 *  - no PII in fixtures/docs (IC / phone / bank patterns)
 *  - FR-14: Telegram sends only to chat ids resolved from telegram_links /
 *    the requesting chat (never client contacts, never hardcoded ids)
 *  - callback data prefixes ≤ 64 bytes (Telegram limit)
 *  - CSP + security headers present in next.config
 * Full-history gitleaks, live RLS and the audio-bucket check run in CI /
 * prod (documented in docs/security-pass.md).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Recursively collect text files (skipping build dirs). */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '.git' || name === 'test-results' || name === 'coverage') continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|json|md|sql|csv|sh|yml|yaml)$/.test(name) || name === '.env.example') out.push(p);
  }
  return out;
}

const FILES = walk(ROOT);

describe('B73: no secrets in the working tree', () => {
  const SECRET_PATTERNS: [string, RegExp][] = [
    ['Supabase secret key literal', /\bsb_secret_[A-Za-z0-9]{20,}\b/],
    ['OpenAI-style key literal', /\bsk-[A-Za-z0-9]{20,}\b/],
    ['Telegram bot token literal', /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/],
    ['Private key block', /-----BEGIN (RSA |EC )?PRIVATE KEY-----/],
    ['AWS key literal', /\bAKIA[0-9A-Z]{16}\b/],
    ['Long assigned token value', /\b(api_key|apiKey|token|secret)\s*[:=]\s*['"][A-Za-z0-9+\/_-]{32,}['"]/i],
  ];

  for (const [label, re] of SECRET_PATTERNS) {
    it(`no ${label}`, () => {
      const hits: string[] = [];
      for (const f of FILES) {
        if (f.includes('security-pass.test')) continue; // this file's own patterns
        let text: string;
        try {
          text = readFileSync(f, 'utf8');
        } catch {
          continue;
        }
        if (re.test(text)) hits.push(path.relative(ROOT, f));
      }
      expect(hits, `secrets found in: ${hits.join(', ')}`).toEqual([]);
    });
  }
});

describe('B73: no PII in fixtures / docs / templates', () => {
  const PII_DIRS = ['fixtures', 'docs', 'templates', 'supabase'];
  const PII_PATTERNS: [string, RegExp][] = [
    ['Malaysian IC number', /\b\d{6}-\d{2}-\d{4}\b/],
    ['Malaysian mobile number', /\b01\d[- ]?\d{3}[- ]?\d{4}\b/],
    ['bank account run', /\b\d{10,16}\b/],
    ['real-looking email', /\b[A-Za-z0-9._%+-]+@(?!setia\.local|example|test|claude)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
  ];

  const files = FILES.filter((f) => PII_DIRS.some((d) => f.startsWith(path.join(ROOT, d))));

  for (const [label, re] of PII_PATTERNS) {
    it(`no ${label} in fixtures/docs/templates`, () => {
      const hits: string[] = [];
      for (const f of files) {
        let text: string;
        try {
          text = readFileSync(f, 'utf8');
        } catch {
          continue;
        }
        if (re.test(text)) hits.push(path.relative(ROOT, f));
      }
      expect(hits, `PII found in: ${hits.join(', ')}`).toEqual([]);
    });
  }
});

describe('B73: FR-14 — Telegram sends only to linked owner chats', () => {
  const telegramSources = ['lib/telegram/callbacks.ts', 'lib/telegram/handlers.ts', 'lib/telegram/bot.ts', 'lib/telegram/format.ts'];

  it('no hardcoded chat ids and no sends to numeric literals', () => {
    for (const rel of telegramSources) {
      const text = readFileSync(path.join(ROOT, rel), 'utf8');
      expect(/\bchat_?id\s*[:=]\s*\d{6,}\b/.test(text), `${rel} hardcodes a chat id`).toBe(false);
      expect(/sendMessage\(\s*\d{6,}/.test(text), `${rel} sends to a numeric literal`).toBe(false);
      expect(/sendDocument\(\s*\d{6,}/.test(text), `${rel} sends a document to a numeric literal`).toBe(false);
    }
  });

  it('send targets derive from the requesting chat / telegram_links (source audit)', () => {
    const callbacks = readFileSync(path.join(ROOT, 'lib/telegram/callbacks.ts'), 'utf8');
    // the ONLY chat id used for sends is the callback message's own chat
    expect(callbacks).toMatch(/const chatId = query\.message\?\.chat\.id/);
    const handlers = readFileSync(path.join(ROOT, 'lib/telegram/handlers.ts'), 'utf8');
    // unknown users are rejected before any processing (link required)
    expect(handlers).toMatch(/telegram_links/);
  });

  it('callback data length guards exist and shapes stay ≤ 64 bytes', () => {
    const callbacks = readFileSync(path.join(ROOT, 'lib/telegram/callbacks.ts'), 'utf8');
    const format = readFileSync(path.join(ROOT, 'lib/telegram/format.ts'), 'utf8');
    // runtime guard rejects > 64 bytes on the callback path
    expect(callbacks).toMatch(/> 64/);
    expect(((callbacks + format).match(/64 bytes/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // the ap:/jt: templates are constructed with short prefixes; the worst
    // case qa:{uuid}:{optionId} = 3 + 36 + 1 + ~12 optionId is still < 64
    const worst = `qa:${'00000000-0000-0000-0000-000000000000'}:option-12`;
    expect(new TextEncoder().encode(worst).length).toBeLessThanOrEqual(64);
  });
});

describe('B73: headers (TECH §11.1)', () => {
  it('CSP, Referrer-Policy, Permissions-Policy, nosniff all set in next.config', () => {
    const cfg = readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
    expect(cfg).toContain("default-src 'self'");
    expect(cfg).toContain('frame-ancestors');
    expect(cfg).toMatch(/Referrer-Policy.*strict-origin-when-cross-origin/);
    expect(cfg).toMatch(/Permissions-Policy.*microphone=\(self\)/);
    expect(cfg).toMatch(/X-Content-Type-Options.*nosniff/);
  });

  it('script-src includes the hydration allowances (documented deviation)', () => {
    const cfg = readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
    expect(cfg).toContain("script-src 'self' 'unsafe-inline'");
  });
});

describe('B73: admin client isolation (source audit)', () => {
  it('lib/db/admin is never imported from components/** or any use-client file', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      const rel = path.relative(ROOT, f).replaceAll('\\', '/');
      if (!rel.startsWith('components/') && !rel.startsWith('app/')) continue;
      let text: string;
      try {
        text = readFileSync(f, 'utf8');
      } catch {
        continue;
      }
      const isClient = text.includes("'use client'") || text.includes('"use client"');
      // spec §11.1: forbidden in components/** and 'use client' files;
      // server components and route handlers legitimately use it after auth
      if (rel.startsWith('components/') || (isClient && !rel.startsWith('app/api/'))) {
        if (/from ['"][^'"]*lib\/db\/admin['"]/.test(text)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
