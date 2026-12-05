import { describe, expect, it } from 'vitest';
import { paymentPlan, parseDay } from '../reports';
import { tidyOps, tidySpec } from '../tidy';
import { buildCatalogue, generateEvents } from '@/scripts/tsl-demo/generate';
import type { JobSpec } from '@/lib/domain/jobspec';

const { catalogue } = buildCatalogue();
const spec = (over: Partial<JobSpec>): JobSpec => ({ ...generateEvents()[0]!.spec, rehearsal_dates: [], ...over });
const line = (item_ref: string | null, free_text: string): JobSpec['lines'][number] => ({
  id: 'l1', item_ref, free_text, quantity: null, size: null, preset_id: null, days: null, hours: null, pax: null, notes: null, confidence: 1, origin: 'extracted',
});

describe('tidySpec', () => {
  it('drops a date the model invented from the message date', () => {
    expect(tidySpec(spec({ show_dates: ['2026-12-05'] }), catalogue, 'conference, quote please', '2026-12-05').show_dates).toEqual([]);
    expect(tidySpec(spec({ show_dates: ['2026-12-05'] }), catalogue, 'sound for tonight', '2026-12-05').show_dates).toEqual(['2026-12-05']);
  });
  it('removes head-count phrases and defaults packages to one', () => {
    const out = tidySpec(spec({ lines: [line(null, 'dalam 2000 orang'), line('PKG-CONF', 'conference sound'), line('MIC-HH', 'mics')] }), catalogue, 'x', '2026-12-05');
    expect(out.lines.map((l) => l.quantity)).toEqual([1, null]);
  });
});

describe('tidyOps', () => {
  it('turns an "extra setup day" line into a rehearsal change', () => {
    const [op] = tidyOps([{ op: 'add_line', line: { ...line(null, 'setup day'), id: undefined, origin: undefined } as never, evidence: 'add one setup day', confidence: 1 }], spec({}));
    expect(op).toMatchObject({ op: 'set_rehearsal', count: 1 });
  });
});

describe('owner reports helpers', () => {
  it('reads Malaysian and English dates, rolling into next year', () => {
    expect(parseDay('19 dec', '2026-12-05')).toBe('2026-12-19');
    expect(parseDay('3 Mac', '2026-12-05')).toBe('2027-03-03');
    expect(parseDay('esok', '2026-12-05')).toBe('2026-12-06');
    expect(parseDay('31 feb', '2026-12-05')).toBeNull();
  });
  it('splits 50/30/20 with no sen lost', () => {
    const plan = paymentPlan(2_911_120, 1_455_600, [{ label: 'a', bps: 5000 }, { label: 'b', bps: 3000 }, { label: 'c', bps: 2000 }]);
    expect(plan.reduce((n, p) => n + p.amount_sen, 0)).toBe(2_911_120);
    expect(plan[0]!.amount_sen).toBe(1_455_600);
  });
});

describe('synthetic dataset', () => {
  it('is deterministic, fully priced and about 14 events a month', () => {
    const events = generateEvents();
    expect(events).toHaveLength(generateEvents().length);
    expect(events.every((e) => e.result.unpriced.length === 0)).toBe(true);
    expect(events.filter((e) => e.spec.show_dates[0]!.startsWith('2026-10'))).toHaveLength(14);
  });
});

describe('phantom lines', () => {
  it('drops the echoed opening sentence, "berapa?" and a repeated package', () => {
    const note = 'Corporate night at PICC on 20 January 2027, 300 pax, conference sound.';
    const out = tidySpec(
      spec({ lines: [line(null, 'Corporate night at PICC on 20 January 2027, 300 pax'), line(null, 'Berapa?'), line('PKG-CONF', 'conference sound'), line('PKG-CONF', 'sound'), line(null, 'laser show')] }),
      catalogue, note, '2026-12-05',
    );
    expect(out.lines.map((l) => l.free_text)).toEqual(['conference sound', 'laser show']);
  });
});
