/**
 * lib/ai/mock.ts — fixture-backed provider for tests, CI, Playwright and
 * sandbox sample-note caching (TECH §6.1).
 *
 * Looks up fixtures/sandbox/*.json and fixtures/eval/*.json by
 * sha256(normalised input); unknown input → deterministic minimal JSON.
 * (Fixture files land with B29/B33; the lookup itself is here from B25.)
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AIProvider, ChatMessage, CompleteOpts } from './provider';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Fixture lookup must survive bundling: in dev/vitest __dirname/../../fixtures
// resolves to the repo root; in a serverless bundle (Vercel) the traced
// files may land one level deeper or under process.cwd() — try each.
function findFixturesRoot(): string {
  const candidates = [
    path.resolve(__dirname, '../../fixtures'), // dev + vitest
    path.resolve(__dirname, '../../../fixtures'), // bundled one level deeper
    path.resolve(process.cwd(), 'fixtures'), // serverless (traced to cwd)
  ];
  for (const c of candidates) {
    if (existsSync(path.join(c, 'sandbox'))) return c;
  }
  return candidates[0]!;
}

/** Normalise text for hashing: trim, collapse whitespace, lowercase. */
export function normaliseForHash(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hashInput(text: string): string {
  return createHash('sha256').update(normaliseForHash(text)).digest('hex');
}

/** Deterministic minimal JSON for unknown inputs (stable across runs). */
export function unknownInputJson(text: string): string {
  return JSON.stringify({
    note: 'mock provider: no fixture matched',
    hash: hashInput(text),
    echo: normaliseForHash(text).slice(0, 120),
  });
}

function findFixture(transcript: string): Record<string, unknown> | null {
  const hash = hashInput(transcript);
  for (const dir of ['sandbox', 'eval']) {
    const dirPath = path.join(findFixturesRoot(), dir);
    if (!existsSync(dirPath)) continue;
    let names: string[];
    try {
      names = readdirSync(dirPath);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const raw = JSON.parse(readFileSync(path.join(dirPath, name), 'utf8')) as Record<string, unknown>;
        if (raw.hash === hash || raw.transcript === transcript) return raw;
      } catch {
        // malformed fixture file — skip
      }
    }
  }
  return null;
}

const fixtureFieldFor = (purpose: CompleteOpts['purpose']): string => {
  switch (purpose) {
    case 'change':
      return 'change_output';
    case 'question':
      return 'question_output';
    case 'reply':
      return 'reply_output';
    default:
      return 'extraction';
  }
};

/**
 * Extract the transcript from a prompt user message: prompts wrap the
 * (redacted) transcript in triple quotes (§6.4/§6.5). Falls back to the
 * whole message for direct calls.
 */
function transcriptFromUserMessage(content: string): string {
  const m = /"""\n?([\s\S]*?)\n?"""/.exec(content);
  if (m) return m[1]!.trim();
  return content.trim();
}

export const mockProvider: AIProvider = {
  name: 'mock',
  capabilities: {
    asr: true,
    vision: true,
    jsonMode: true,
    acceptsAudio: ['audio/ogg', 'audio/opus', 'audio/webm', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/mpeg', 'audio/wav', 'audio/flac'],
  },

  async transcribe(audio, mime) {
    // Deterministic: the "transcript" is a hash-stable echo of the bytes.
    // (Real sample transcripts come from fixtures at the sandbox layer.)
    void mime;
    const hash = createHash('sha256').update(Buffer.from(audio)).digest('hex');
    return {
      text: `[mock transcript ${hash.slice(0, 8)}]`,
      language: null,
      segments: [],
      provider: 'mock',
      duration_s: null,
    };
  },

  async complete(messages: ChatMessage[], opts: CompleteOpts) {
    const userContent = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const transcript = transcriptFromUserMessage(userContent);
    const fixture = findFixture(transcript);
    if (fixture) {
      const payload = fixture[fixtureFieldFor(opts.purpose)] ?? fixture;
      return { text: typeof payload === 'string' ? payload : JSON.stringify(payload) };
    }
    return { text: unknownInputJson(transcript) };
  },

  async completeVision(messages, image) {
    void image;
    const userText = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    return { text: unknownInputJson(userText) };
  },
};
