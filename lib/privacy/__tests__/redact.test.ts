/**
 * B28 tests — PII redaction (lib/privacy/redact.ts, TECH §11.2) and
 * language spans (lib/ai/lang-words.ts, TECH §6.9).
 * ≥ 15 redaction cases incl. false-positive checks.
 */

import { describe, it, expect } from 'vitest';
import { redact } from '../redact';
import { languageSpans } from '../../ai/lang-words';

describe('redact — PII patterns (TECH §11.2)', () => {
  // 1. IC number
  it('redacts MY IC numbers (all separator shapes)', () => {
    expect(redact('My IC is 900123456789')).toBe('My IC is [IC]');
    expect(redact('IC: 900123-45-6789')).toContain('[IC]');
    expect(redact('IC: 900123 45 6789')).toContain('[IC]');
  });
  // 2. IC false positive: dates must survive ("14 Dec 2026")
  it('does NOT redact dates like 14 Dec 2026', () => {
    const out = redact('Show on 14 Dec 2026 at MITEC');
    expect(out).toContain('14 Dec 2026');
  });
  // 3. mobile phone
  it('redacts mobile numbers (+60 / 0 prefixes, separators)', () => {
    expect(redact('Call me at 0123456789')).toContain('[PHONE]');
    expect(redact('Call +6012-345 6789')).toContain('[PHONE]');
    expect(redact('Call 012-3456789')).toContain('[PHONE]');
  });
  // 4. landline
  it('redacts landline numbers', () => {
    expect(redact('Office 03-1234567')).toContain('[PHONE]');
    expect(redact('Office 04 555 1234')).toContain('[PHONE]');
  });
  // 5. phone false positive: quantities survive
  it('does NOT redact quantities like 1,500 pax', () => {
    const out = redact('around 1,500 pax bro');
    expect(out).toBe('around 1,500 pax bro');
  });
  it('does NOT redact "6m x 3.5m" sizes', () => {
    const out = redact('LED 6m x 3.5m please');
    expect(out).toBe('LED 6m x 3.5m please');
  });
  it('does NOT redact RM amounts like RM45,000', () => {
    const out = redact('budget RM45,000 okay');
    expect(out).toBe('budget RM45,000 okay');
  });
  it('does NOT redact plain item counts (12 moving heads)', () => {
    const out = redact('12 moving heads and 4 follow spot');
    expect(out).toBe('12 moving heads and 4 follow spot');
  });
  // 6. email
  it('redacts emails', () => {
    expect(redact('email me at boss@example.com.my')).toContain('[EMAIL]');
    expect(redact('ali.b+test@domain.co')).toContain('[EMAIL]');
  });
  // 7. bank-account-like runs
  it('redacts 10–16 digit runs (bank-account-like)', () => {
    expect(redact('transfer to 12345678901234')).toContain('[ACCOUNT]');
  });
  it('does NOT redact 9-digit or shorter runs', () => {
    const out = redact('table for 123456789');
    expect(out).not.toContain('[ACCOUNT]');
  });
  // 8. spoken digit runs (8+ number words)
  it('redacts 8+ consecutive spoken number words', () => {
    expect(redact('satu dua tiga empat lima enam tujuh lapan')).toContain('[NUMBER]');
    expect(redact('one two three four five six seven eight nine')).toContain('[NUMBER]');
  });
  it('does NOT redact 3 number words in normal speech', () => {
    const out = redact('dua mic and tiga lampu');
    expect(out).toBe('dua mic and tiga lampu');
  });
  // 9. honorific + name
  it('redacts honorific + name (EN and BM)', () => {
    expect(redact('Encik Ahmad called yesterday')).toBe('Encik [name] called yesterday');
    expect(redact('Mr. Tan wants a quote')).toBe('Mr. [name] wants a quote');
    expect(redact('Dato Sri Anwar approved it')).toContain('Dato [name]');
  });
  it('keeps honorific word itself (replacement keeps $1)', () => {
    const out = redact('Puan Fatimah from the agency');
    expect(out).toMatch(/^Puan \[name\]/);
  });
  // 10. multiple patterns in one string
  it('redacts multiple patterns at once', () => {
    const out = redact('Encik Ali, 0123456789, ali@x.com, IC 900123456789');
    expect(out).toContain('[name]');
    expect(out).toContain('[PHONE]');
    expect(out).toContain('[EMAIL]');
    expect(out).toContain('[IC]');
  });
  // 11. BM speech untouched otherwise
  it('keeps ordinary BM text intact', () => {
    const inText = 'Salam bos, saya nak tempah sound system untuk majlis kenduri 26 Disember.';
    expect(redact(inText)).toBe(inText);
  });
  // 12. dates with dots/slashes survive (2026-12-14)
  it('keeps ISO dates and 14/12 shapes', () => {
    const out = redact('event on 2026-12-14 and 14/12');
    expect(out).toContain('2026-12-14');
    expect(out).toContain('14/12');
  });
});

describe('languageSpans (TECH §6.9)', () => {
  it('tags BM and EN tokens with char-offset spans', () => {
    const spans = languageSpans('saya nak big concert sound');
    const bm = spans.filter((s) => s.lang === 'ms');
    const en = spans.filter((s) => s.lang === 'en');
    expect(bm.length).toBeGreaterThan(0);
    expect(en.length).toBeGreaterThan(0);
    // spans point into the original text
    for (const s of spans) {
      expect(s.end).toBeGreaterThan(s.start);
    }
  });
  it('merges runs of the same language', () => {
    const spans = languageSpans('saya nak big concert sound system');
    // "saya nak" merged into one span; "big concert sound system" another
    expect(spans.length).toBe(2);
    expect(spans[0]!.text).toBe('saya nak');
    expect(spans[1]!.text).toBe('big concert sound system');
  });
  it('BM affix rules (ber-, me-, -kan, -nya) count as BM', () => {
    const spans = languageSpans('berjalan memasang lampu kecilnya');
    expect(spans.every((s) => s.lang === 'ms')).toBe(true);
  });
  it('language = mixed when each side ≥ 15% of tokens', () => {
    const mixed = languageSpans('saya nak big concert sound system untuk show malam tu');
    expect(mixed.length).toBeGreaterThanOrEqual(2);
  });
  it('pure EN text → single EN span', () => {
    const spans = languageSpans('we need twelve moving heads next Saturday');
    expect(spans).toHaveLength(1);
    expect(spans[0]!.lang).toBe('en');
  });
});
