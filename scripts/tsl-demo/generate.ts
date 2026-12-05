/**
 * scripts/tsl-demo/generate.ts — deterministic synthetic operating history:
 * four months of events (about 14 a month), priced by the real engine, with
 * bookings that never double-book except where the demo needs a tight date.
 * Everything is invented.
 */

import { priceQuote } from '../../lib/engine/pricing';
import type { Catalogue, QuoteResult, RuleSet } from '../../lib/engine/types';
import { JobSpec } from '../../lib/domain/jobspec';
import { CONFIG, INVENTORY, ITEMS, RULES, VENUES } from './data';

export const TODAY = '2026-12-05';

export function buildCatalogue(): { catalogue: Catalogue; rules: RuleSet } {
  const items: Catalogue['items'] = {};
  ITEMS.forEach((it, i) => (items[it.code] = { ...it, sort_order: i + 1 }));
  const categoryOrder: Record<string, number> = {};
  const categoryLabels: Record<string, string> = {};
  for (const c of CONFIG.categories) {
    categoryOrder[c.key] = c.order;
    categoryLabels[c.key] = c.label;
  }
  const catalogue: Catalogue = {
    items,
    categoryOrder,
    categoryLabels,
    gearCategories: CONFIG.categories.filter((c) => c.gear_list).map((c) => c.key),
    crewCategories: CONFIG.categories.filter((c) => c.crew_list).map((c) => c.key),
  };
  const p = (kind: string) => RULES.find((r) => r.kind === kind)?.params ?? null;
  const rules = {
    tax: p('tax'),
    deposit: p('deposit'),
    multiDay: p('multi_day_discount'),
    rehearsal: p('rehearsal_day'),
    minimum: p('minimum_charge'),
    surcharges: RULES.filter((r) => r.kind === 'surcharge').map((r) => r.params),
    margin: p('margin_guardrail'),
    overtime: p('overtime'),
  } as unknown as RuleSet;
  return { catalogue, rules };
}

// ---------------------------------------------------------------- helpers
let seed = 20261205;
const rand = (): number => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (a: number, b: number): number => a + Math.floor(rand() * (b - a + 1));
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type L = [code: string, qty: number | null, preset?: string];
type Archetype = { kind: string; title: string; pax: [number, number]; days: number; setup: number; venues?: string[]; lines: L[] };

const ARCHETYPES: Archetype[] = [
  { kind: 'annual dinner', title: 'Annual dinner', pax: [300, 1100], days: 1, setup: 1, lines: [['PKG-KARA', 1], ['PKG-LX-DIN', 1], ['LED-P39', null, 'std'], ['MIC-HH', 2]] },
  { kind: 'annual dinner', title: 'Appreciation night', pax: [200, 450], days: 1, setup: 0, lines: [['PKG-WED', 1], ['LX-PAR', 16], ['VID-PROJ', 1]] },
  { kind: 'wedding', title: 'Wedding reception', pax: [400, 900], days: 1, setup: 0, lines: [['PKG-WED', 1], ['LX-PAR', 12], ['SFX-SPARK', 4], ['SFX-FOG', 1]] },
  { kind: 'conference', title: 'Industry conference', pax: [150, 600], days: 2, setup: 1, lines: [['PKG-CONF', 1], ['MIC-LAP', 2], ['MIC-GOOSE', 1], ['VID-PROJ', 2], ['VID-PLAY', 1]] },
  { kind: 'conference', title: 'Leadership summit', pax: [200, 500], days: 1, setup: 1, lines: [['PKG-CONF', 1], ['LED-P29', null, 'main'], ['MIC-HS', 2], ['STG-ROSTRUM', 1], ['CRW-PM', 1]] },
  { kind: 'product launch', title: 'Product launch', pax: [150, 400], days: 1, setup: 1, lines: [['PKG-CONF', 1], ['LED-P29', null, 'wide'], ['LX-SPOT', 6], ['SFX-CO2', 4], ['CRW-PM', 1]] },
  { kind: 'car launch', title: 'Car launch and reveal', pax: [200, 500], days: 1, setup: 2, lines: [['PKG-WED', 1], ['LED-P39', null, 'wide'], ['LX-BEAM', 8], ['SFX-REVEAL', 1], ['SFX-FOG', 2], ['CRW-PM', 1]] },
  { kind: 'concert', title: 'Showcase concert', pax: [1200, 2800], days: 1, setup: 1, lines: [['PKG-KARA', 1], ['BAND-KIT', 1], ['MON-X15', 6], ['IEM', 4], ['LX-SPOT', 8], ['LX-BLIND', 6], ['LED-P39', null, 'std'], ['STG-DECK', 24]] },
  { kind: 'outdoor', title: 'Community carnival stage', pax: [800, 2500], days: 2, setup: 1, venues: ['Dataran Shah Alam'], lines: [['PKG-DVDOSC', 1], ['STG-ROOF', 1], ['STG-DECK', 24], ['LED-OUT', null, 'std'], ['PWR-GEN', 1]] },
  { kind: 'outstation', title: 'Roadshow dinner', pax: [300, 700], days: 1, setup: 1, venues: ['SPICE Arena', 'Persada Johor', 'Ipoh Convention Centre'], lines: [['PKG-WED', 1], ['LED-P39', null, 'side'], ['PERDIEM', 6], ['HOTEL', 3], ['TRN-KM', 700]] },
];

export type EventStatus = 'completed' | 'confirmed' | 'quoted' | 'postponed' | 'cancelled';

export type SyntheticEvent = {
  ref: string;
  client: string;
  kind: string;
  status: EventStatus;
  spec: JobSpec;
  result: QuoteResult;
  out_date: string;
  back_date: string;
  demand: { inventory_code: string; quantity: number }[];
  subrented: { inventory_code: string; quantity: number; supplier: string }[];
  paid: { amount_sen: number; kind: 'deposit' | 'other' | 'balance'; on: string }[];
};

type Design = { date: string; days?: number; setup?: number; archetype: number; pax: number; venue: string; status: EventStatus; title: string; lines?: L[] };

/** Hand-placed dates that the demo script relies on. */
const DESIGNED: Design[] = [
  { date: '2026-12-05', archetype: 0, pax: 700, venue: 'One World Hotel', status: 'confirmed', title: 'Insurance group annual dinner', setup: 1 },
  { date: '2026-12-05', archetype: 2, pax: 600, venue: 'Setia City Convention Centre', status: 'confirmed', title: 'Wedding reception, Setia Alam', setup: 0 },
  { date: '2026-12-06', archetype: 3, pax: 300, venue: 'PICC', status: 'confirmed', title: 'Education summit', days: 2, setup: 1 },
  // Saturday 19 December: the tight date
  { date: '2026-12-19', archetype: 0, pax: 1500, venue: 'KLCC Convention Centre', status: 'confirmed', title: 'Bank annual dinner, KLCC', setup: 1,
    lines: [['PKG-KARA', 1], ['LX-SPOT', 12], ['LED-P39', null, 'std'], ['MIC-HH', 8], ['LX-FS', 2]] },
  { date: '2026-12-19', archetype: 7, pax: 1100, venue: 'Axiata Arena concourse', status: 'confirmed', title: 'Year-end showcase', setup: 0,
    lines: [['PKG-KARA', 1], ['MIC-HH', 6], ['LX-BEAM', 10], ['STG-DECK', 12]] },
  { date: '2026-12-31', archetype: 8, pax: 2500, venue: 'Dataran Shah Alam', status: 'confirmed', title: 'New Year countdown stage', days: 1, setup: 1 },
  { date: '2026-12-12', archetype: 6, pax: 350, venue: 'MITEC', status: 'quoted', title: 'EV launch and reveal', setup: 2 },
  { date: '2026-12-26', archetype: 2, pax: 800, venue: 'Putrajaya Marriott', status: 'quoted', title: 'Year-end wedding, Putrajaya', setup: 0 },
  { date: '2026-11-28', archetype: 7, pax: 1800, venue: 'MIECC', status: 'completed', title: 'University convocation concert', setup: 1 },
  { date: '2026-12-20', archetype: 5, pax: 250, venue: 'WTC KL', status: 'postponed', title: 'Beverage launch (licensing delay)', setup: 1 },
  { date: '2026-12-13', archetype: 1, pax: 280, venue: 'Sunway Pyramid Convention', status: 'cancelled', title: 'Sales kick-off night', setup: 0 },
];

/** Dates left free for live demo enquiries. */
const KEEP_FREE = ['2026-12-19', '2027-01-20', '2027-02-18'];

const OWNED = new Map(INVENTORY.map((i) => [i.code, i]));

export function generateEvents(): SyntheticEvent[] {
  seed = 20261205;
  const { catalogue, rules } = buildCatalogue();
  const used = new Map<string, number>(); // code|date -> committed quantity
  const out: SyntheticEvent[] = [];
  let n = 0;

  const build = (d: Design, strict: boolean): boolean => {
    const a = ARCHETYPES[d.archetype]!;
    const days = d.days ?? a.days;
    const setup = d.setup ?? a.setup;
    const show = Array.from({ length: days }, (_, i) => addDays(d.date, i));
    const rehearsal = Array.from({ length: setup }, (_, i) => addDays(d.date, i - setup));
    const venue = VENUES.find((v) => v.label === d.venue)!;
    const lines = (d.lines ?? a.lines).map(([code, qty, preset], i) => ({
      id: `l${i + 1}`, item_ref: code, free_text: catalogue.items[code]!.name.slice(0, 120), quantity: qty, size: null,
      preset_id: preset ?? null, days: null, hours: null, pax: null, notes: null, confidence: 1, origin: 'owner' as const,
    }));
    const spec = JobSpec.parse({
      schema_version: 1,
      title: d.title.slice(0, 80),
      event_type: a.kind,
      venue: { label: venue.label, city: venue.city },
      show_dates: show,
      rehearsal_dates: rehearsal,
      pax: d.pax,
      hours_per_day: 8,
      flags: venue.outstation ? { outstation: true } : {},
      client_label: null,
      lines,
      language: 'mixed',
      field_confidence: {},
      assumptions: [],
      next_line_seq: lines.length + 1,
    });
    const result = priceQuote({ spec, catalogue, rules, payments_sen: [] });
    if (result.unpriced.length > 0) throw new Error(`${d.title}: unpriced ${JSON.stringify(result.unpriced)}`);

    const demand = new Map<string, number>();
    for (const line of result.lines) {
      if (line.kind !== 'item' || !line.item_code) continue;
      for (const link of catalogue.items[line.item_code]!.inventory) {
        const q = link.basis === 'quantity' ? line.quantity * link.qty_per : link.qty_per;
        demand.set(link.inventory_code, (demand.get(link.inventory_code) ?? 0) + Math.ceil(q));
      }
    }
    const span = [...rehearsal, ...show];
    const holds = d.status === 'confirmed' || d.status === 'completed' || d.status === 'quoted';
    const subrented: SyntheticEvent['subrented'] = [];
    const own: SyntheticEvent['demand'] = [];
    for (const [code, q] of demand) {
      const inv = OWNED.get(code)!;
      const busiest = Math.max(0, ...span.map((day) => used.get(`${code}|${day}`) ?? 0));
      const free = Math.max(0, inv.quantity_owned - busiest);
      if (q > free && strict) return false;
      if (q > free) subrented.push({ inventory_code: code, quantity: q - free, supplier: inv.subrent_label ?? 'to be sourced' });
      if (Math.min(q, free) > 0) own.push({ inventory_code: code, quantity: Math.min(q, free) });
    }
    if (holds) for (const o of own) for (const day of span) used.set(`${o.inventory_code}|${day}`, (used.get(`${o.inventory_code}|${day}`) ?? 0) + o.quantity);

    const total = result.totals.total_sen;
    const first = result.totals.deposit_required_sen;
    const second = Math.round(total * 0.3);
    const lastShow = show[show.length - 1]!;
    const paid: SyntheticEvent['paid'] = [];
    const quotedOn = addDays(span[0]!, -between(18, 55));
    const onDay = quotedOn > TODAY ? addDays(TODAY, -between(1, 10)) : quotedOn;
    if (d.status === 'confirmed' || d.status === 'completed' || d.status === 'postponed') paid.push({ amount_sen: first, kind: 'deposit', on: onDay });
    if (d.status === 'completed') {
      paid.push({ amount_sen: second, kind: 'other', on: show[0]! });
      if (addDays(lastShow, 7) <= TODAY) paid.push({ amount_sen: total - first - second, kind: 'balance', on: addDays(lastShow, between(5, 7)) });
    }

    n += 1;
    const ref = `SYN-${String(n).padStart(3, '0')}`;
    out.push({
      ref,
      client: `Client ${String.fromCharCode(65 + ((n - 1) % 26))}${n > 26 ? Math.floor((n - 1) / 26) : ''}`,
      kind: a.kind,
      status: d.status,
      spec: { ...spec, client_label: `Client ${String.fromCharCode(65 + ((n - 1) % 26))}${n > 26 ? Math.floor((n - 1) / 26) : ''}` },
      result,
      out_date: span.sort()[0]!,
      back_date: addDays(lastShow, 1),
      demand: own,
      subrented,
      paid,
    });
    return true;
  };

  for (const d of DESIGNED) build(d, false);

  for (const [month, count] of [['2026-10', 14], ['2026-11', 13], ['2026-12', 5], ['2027-01', 11]] as const) {
    let made = 0;
    for (let attempt = 0; made < count && attempt < 600; attempt++) {
      const idx = between(0, ARCHETYPES.length - 1);
      const a = ARCHETYPES[idx]!;
      const date = `${month}-${String(between(3, 28)).padStart(2, '0')}`;
      const window = Array.from({ length: a.setup + a.days }, (_, i) => addDays(date, i - a.setup));
      if (window.some((day) => KEEP_FREE.includes(day))) continue;
      const venue = a.venues ? pick(a.venues) : pick(VENUES.filter((v) => !v.outstation && v.label !== 'Dataran Shah Alam')).label;
      const past = addDays(date, a.days - 1) < TODAY;
      if (!past && date <= TODAY) continue;
      const roll = rand();
      const status: EventStatus = past ? (roll < 0.9 ? 'completed' : 'cancelled') : date < '2027-01-01' ? (roll < 0.75 ? 'confirmed' : 'quoted') : roll < 0.55 ? 'confirmed' : roll < 0.95 ? 'quoted' : 'postponed';
      const pax = Math.round(between(a.pax[0], a.pax[1]) / 50) * 50;
      if (build({ date, archetype: idx, pax, venue, status, title: `${a.title}, ${venue}` }, true)) made++;
    }
  }

  return out.sort((x, y) => x.out_date.localeCompare(y.out_date));
}
