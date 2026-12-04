import { describe, it, expect } from 'vitest';
import { roundHalfUp, applyBps, formatRM, formatBps, parseRMInput } from '../money';
import { addDays, eachDay, isWeekday, rangeOverlap } from '../dates';

// T15 — rounding (TECH §5.10)
describe('T15 — money rounding (money.ts)', () => {
  it('applyBps rounds half-up away from zero', () => {
    expect(applyBps(25, 600)).toBe(2);      // 1.5 -> 2
    expect(applyBps(12345, 800)).toBe(988); // 987.6 -> 988
    expect(applyBps(783340, 3000)).toBe(235002);
    expect(applyBps(-25, 600)).toBe(-2);    // -1.5 -> -2
  });

  it('roundHalfUp divides integers, .5 away from zero', () => {
    expect(roundHalfUp(7, 2)).toBe(4);    // 3.5 -> 4
    expect(roundHalfUp(-7, 2)).toBe(-4);  // -3.5 -> -4
    expect(roundHalfUp(6, 2)).toBe(3);
    expect(roundHalfUp(5, 2)).toBe(3);    // 2.5 -> 3
    expect(roundHalfUp(-5, 2)).toBe(-3);
    expect(roundHalfUp(1, 3)).toBe(0);
    expect(roundHalfUp(2, 3)).toBe(1);    // 0.666 -> 1
  });

  it('formatRM formats sen to RM with thousands separators', () => {
    expect(formatRM(4500000)).toBe('RM45,000.00');
    expect(formatRM(-150)).toBe('-RM1.50');
    expect(formatRM(0)).toBe('RM0.00');
    expect(formatRM(100)).toBe('RM1.00');
    expect(formatRM(123456789)).toBe('RM1,234,567.89');
    expect(formatRM(-4790000)).toBe('-RM47,900.00');
  });

  it('formatBps prints one decimal, dropping .0', () => {
    expect(formatBps(5000)).toBe('50%');
    expect(formatBps(875)).toBe('8.8%'); // 8.75 -> 8.8 via roundHalfUp(bps,10)
    expect(formatBps(600)).toBe('6%');
    expect(formatBps(2500)).toBe('25%');
    expect(formatBps(0)).toBe('0%');
    expect(formatBps(10000)).toBe('100%');
  });

  it('applyBps with bps 0 is 0 and preserves sign', () => {
    expect(applyBps(999, 0)).toBe(0);
  });
});

// parseRMInput — owner-typed RM text → integer sen (B47 PaymentsCard form).
// parseRM in lib/ai is server-import-only (papaparse); the console form needs
// the same conversion client-side, so money.ts owns it.
describe('parseRMInput (money.ts)', () => {
  it('accepts plain ringgit with separators', () => {
    expect(parseRMInput('22500')).toBe(2250000);
    expect(parseRMInput('22,500')).toBe(2250000);
    expect(parseRMInput('1,234.50')).toBe(123450);
    expect(parseRMInput('RM22,500')).toBe(2250000);
    expect(parseRMInput('rm 9.90')).toBe(990);
  });

  it('rounds half-up to sen exactly once', () => {
    expect(parseRMInput('0.005')).toBe(1);
    expect(parseRMInput('0.015')).toBe(2);
    expect(parseRMInput('10.999')).toBe(1100);
  });

  it('rejects junk, negatives and empty', () => {
    expect(parseRMInput('')).toBe(null);
    expect(parseRMInput('  ')).toBe(null);
    expect(parseRMInput('abc')).toBe(null);
    expect(parseRMInput('-50')).toBe(null);
    expect(parseRMInput('12.34.56')).toBe(null);
    expect(parseRMInput('RM')).toBe(null);
    expect(parseRMInput('1e3')).toBe(null);
    expect(parseRMInput('0x10')).toBe(null);
  });
});

// dates.ts helpers
describe('dates', () => {
  it('addDays crosses months and years', () => {
    expect(addDays('2026-12-14', -2)).toBe('2026-12-12');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-08', 0)).toBe('2027-01-08');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29'); // leap year
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01'); // non-leap
  });

  it('addDays rejects invalid input', () => {
    expect(() => addDays('2026-12-14', 1.5)).toThrow();
    expect(() => addDays('not-a-date', 1)).toThrow();
  });

  it('eachDay lists inclusive ranges', () => {
    expect(eachDay('2026-12-12', '2026-12-14')).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
    expect(eachDay('2026-12-14', '2026-12-14')).toEqual(['2026-12-14']);
  });

  it('eachDay rejects reversed ranges', () => {
    expect(() => eachDay('2026-12-14', '2026-12-12')).toThrow();
  });

  it('isWeekday: 0=Sun..6=Sat', () => {
    // 2026-12-14 is a Monday
    expect(isWeekday('2026-12-14', 1)).toBe(true);  // Monday
    expect(isWeekday('2026-12-14', 0)).toBe(false); // not Sunday
    // 2026-12-19 is a Saturday
    expect(isWeekday('2026-12-19', 6)).toBe(true);
    // 2026-12-26 is a Saturday
    expect(isWeekday('2026-12-26', 6)).toBe(true);
    expect(isWeekday('2026-12-26', 0)).toBe(false);
  });

  it('rangeOverlap detects inclusive overlaps', () => {
    expect(rangeOverlap('2026-12-12', '2026-12-13', '2026-12-13', '2026-12-14')).toBe(true); // touching
    expect(rangeOverlap('2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15')).toBe(false); // disjoint
    expect(rangeOverlap('2026-12-12', '2026-12-20', '2026-12-19', '2026-12-19')).toBe(true);  // contained
    expect(rangeOverlap('2026-12-19', '2026-12-19', '2026-12-12', '2026-12-20')).toBe(true);
  });
});
