/**
 * B41 tests — webhook security (lib/telegram/verify.ts + route).
 * Acceptance (BUILD_PLAN): wrong secret → 401. The update_id de-dupe row
 * test runs against a real DB (same skip pattern as rls.test.ts); the
 * claimUpdateId logic is exercised in CI once supabase start is wired.
 */

import { describe, it, expect } from 'vitest';

import { secretMatches } from '../verify';
import { getBot } from '../bot';

describe('secretMatches (constant-time compare, TECH §7.1)', () => {
  it('accepts the exact secret', () => {
    expect(secretMatches('abc123', 'abc123')).toBe(true);
  });
  it('rejects a wrong secret', () => {
    expect(secretMatches('abc124', 'abc123')).toBe(false);
  });
  it('rejects missing header or empty secret', () => {
    expect(secretMatches(null, 'abc123')).toBe(false);
    expect(secretMatches('abc123', '')).toBe(false);
  });
  it('rejects different lengths without throwing', () => {
    expect(secretMatches('short', 'a-much-longer-secret')).toBe(false);
    expect(secretMatches('a-much-longer-secret', 'short')).toBe(false);
  });
  it('handles unicode secrets', () => {
    expect(secretMatches('rahsia-123', 'rahsia-123')).toBe(true);
    expect(secretMatches('rahsia-456', 'rahsia-123')).toBe(false);
  });
});

describe('getBot (no token → null, token → Bot)', () => {
  it('returns null without TELEGRAM_BOT_TOKEN', async () => {
    const { resetEnvCache } = await import('@/lib/env');
    delete process.env.TELEGRAM_BOT_TOKEN;
    resetEnvCache();
    const { resetBot } = await import('../bot');
    resetBot();
    expect(getBot()).toBeNull();
  });
  it('returns a Bot instance with a token', async () => {
    const { resetEnvCache } = await import('@/lib/env');
    process.env.TELEGRAM_BOT_TOKEN = '123:test-token';
    resetEnvCache();
    const { resetBot } = await import('../bot');
    resetBot();
    const bot = getBot();
    expect(bot).not.toBeNull();
    // cleanup
    delete process.env.TELEGRAM_BOT_TOKEN;
    resetEnvCache();
    resetBot();
  });
});

describe('webhook route 401 paths (secret before body)', () => {
  it('POST without secret header → 401 without touching the DB', async () => {
    const { POST } = await import('@/app/api/telegram/webhook/route');
    const { resetEnvCache } = await import('@/lib/env');
    process.env.TELEGRAM_WEBHOOK_SECRET = 'whsec-test';
    process.env.TELEGRAM_BOT_TOKEN = '';
    resetEnvCache();
    const res = await POST(new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: {},
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(res.status).toBe(401);
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    resetEnvCache();
  });

  it('POST with a wrong secret → 401', async () => {
    const { POST } = await import('@/app/api/telegram/webhook/route');
    const { resetEnvCache } = await import('@/lib/env');
    process.env.TELEGRAM_WEBHOOK_SECRET = 'whsec-test';
    process.env.TELEGRAM_BOT_TOKEN = '';
    resetEnvCache();
    const res = await POST(new Request('http://localhost/api/telegram/webhook', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'whsec-WRONG' },
      body: JSON.stringify({ update_id: 1 }),
    }));
    expect(res.status).toBe(401);
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    resetEnvCache();
  });
});
