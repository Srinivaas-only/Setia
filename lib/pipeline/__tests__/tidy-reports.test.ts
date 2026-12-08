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
    const [op] = tidyOps([{ op: 'add_line', line: { ...line(null, 'setup day'), id: undefined, origin: undefined } as never, evidence: 'add one setup day', confidence: 1 }], spec({}), catalogue);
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

describe('"add 2 more" returned as a new unnamed item', () => {
  const add = (free_text: string) => ({ op: 'add_line' as const, line: { ...line(null, free_text), quantity: 2, id: undefined, origin: undefined } as never, evidence: free_text, confidence: 1 });
  it('raises the quantity of the line already on the job', () => {
    const job = spec({ lines: [{ ...line('MIC-HH', 'mics'), quantity: 4 }] });
    const [op] = tidyOps([add('Wireless handheld mic (Shure ULX-D) - extra')], job, catalogue);
    expect(op).toMatchObject({ op: 'update_line', target: { line_id: 'l1' }, set: { quantity: 6 } });
  });
  it('leaves something unstocked alone', () => {
    const [op] = tidyOps([add('laser show')], spec({}), catalogue);
    expect(op).toMatchObject({ op: 'add_line', line: { item_ref: null } });
  });
});

describe('sentence fragments heard as items', () => {
  it('drops the date and head-count fragments, keeps real unknown requests', () => {
    const lines = ['dinner at Mitech on the 19th of December, 2026', 'Around one thousand five hundred pecks', 'nak buat karnival kat Dataran Shah Alam', 'they want a laser show'].map((t) => line(null, t));
    expect(tidySpec(spec({ lines, venue: { label: 'Dataran Shah Alam', city: null } }), catalogue, 'x', '2026-12-05').lines.map((l) => l.free_text)).toEqual(['they want a laser show']);
  });
});

describe('misheard venues', () => {
  it('snaps "Mytech" to MITEC and fixes the title', () => {
    const out = tidySpec(spec({ venue: { label: 'Mytech', city: null }, title: 'Mytech dinner, 1500 pax' }), catalogue, 'x', '2026-12-05', [{ label: 'MITEC', city: 'Kuala Lumpur', aliases: ['mytech'] }]);
    expect(out.venue).toEqual({ label: 'MITEC', city: 'Kuala Lumpur' });
    expect(out.title).toBe('MITEC dinner, 1500 pax');
  });
  it('flags outstation venues and leaves unknown venues alone', () => {
    const venues = [{ label: 'SPICE Arena', city: 'Penang', aliases: ['spice'], outstation: true }];
    expect(tidySpec(spec({ venue: { label: 'Spice Arena Penang', city: null } }), catalogue, 'x', '2026-12-05', venues).flags.outstation).toBe(true);
    expect(tidySpec(spec({ venue: { label: 'Grand Hall', city: null } }), catalogue, 'x', '2026-12-05', venues).venue?.label).toBe('Grand Hall');
  });
});

describe('the voice note the owner actually sent', () => {
  it('drops "bro insurance company one dinner at mytech" and "around thousand five hundred baht"', () => {
    const lines = ['bro insurance company one dinner at mytech', 'around thousand five hundred baht', 'they want a laser show'].map((t) => line(null, t));
    const out = tidySpec(spec({ lines, pax: 1500, venue: { label: 'Mytech', city: null } }), catalogue, 'x', '2026-12-05', [{ label: 'MITEC', aliases: ['mytech'] }]);
    expect(out.lines.map((l) => l.free_text)).toEqual(['they want a laser show']);
    expect(out.venue?.label).toBe('MITEC');
  });
});

describe('"add N more" that the model dropped', () => {
  const job = spec({ lines: [{ ...line('MIC-HH', 'four wireless mic'), id: 'l4', quantity: 4 }] });
  const note = 'client wants to add two more wireless mic dan and add one setup day on eighteen december';
  const setup = { op: 'set_rehearsal' as const, count: 1, dates: ['2026-12-18'], evidence: 'add one setup day', confidence: 0.9 };
  const raised = (ops: ReturnType<typeof tidyOps>) => ops.filter((o) => o.op === 'update_line');

  it('keeps the mics when the model sends the whole sentence as one new item', () => {
    const add = { op: 'add_line' as const, line: { ...line(null, note), quantity: 2 }, evidence: note, confidence: 1 };
    expect(tidyOps([add, setup], job, catalogue, note)).toMatchObject([{ op: 'update_line', set: { quantity: 6 } }, { op: 'set_rehearsal', count: 1 }]);
  });
  it('raises the existing line from the words themselves', () => {
    const out = tidyOps([setup], job, catalogue, note);
    expect(raised(out)).toMatchObject([{ target: { line_id: 'l4' }, set: { quantity: 6 } }]);
  });
  it('reads Malay and digits', () => {
    expect(raised(tidyOps([], job, catalogue, 'tambah lagi 2 wireless mic'))).toMatchObject([{ set: { quantity: 6 } }]);
  });
  it('does not add twice when the model already did it', () => {
    const done = { op: 'update_line' as const, target: { line_id: 'l4' }, set: { quantity: 6 }, evidence: 'add two more', confidence: 1 };
    expect(tidyOps([done], job, catalogue, note)).toEqual([done]);
  });
  it('leaves refusals, days and items not on the job alone', () => {
    for (const words of ["don't add two more wireless mic", 'add two more setup days', 'add two more lapel mic']) {
      expect(raised(tidyOps([], job, catalogue, words))).toEqual([]);
    }
  });
});
