/**
 * demo-dapur.ts — Demo Dapur fixture, hand-written exactly from TECH_SPEC §10.2.
 * ALL PRICES ARE DEMO VALUES (sen).
 */

import type { Catalogue, RuleSet } from '../../../engine/types';
import type { InventoryItem, Allocation } from './demo-av';

const items: Catalogue['items'] = {};

function item(
  code: string,
  name: string,
  category: 'food' | 'service' | 'rental' | 'delivery',
  unit_type: 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour',
  unit_label: string,
  rate_sen: number,
  cost_sen: number | null,
  extra: Partial<{
    tier_basis: 'quantity' | 'pax' | 'days';
    tiers: { label: string; min: number; max: number | null; rate_sen: number; cost_sen: number | null }[];
    aliases: string[];
    companions: { code: string; mode: 'per_job' | 'per_unit' | 'per_pax'; qty?: number; ratio?: number }[];
    rehearsal_applicable: boolean;
    inventory: { inventory_code: string; basis: 'quantity' | 'pax' | 'fixed'; qty_per: number }[];
  }>,
): void {
  items[code] = {
    code,
    name,
    category,
    unit_type,
    unit_label,
    rate_sen,
    cost_sen,
    tier_basis: extra.tier_basis ?? null,
    tiers: extra.tiers ?? [],
    aliases: extra.aliases ?? [],
    is_package: false,
    presets: [],
    companions: extra.companions ?? [],
    rehearsal_applicable: extra.rehearsal_applicable ?? true,
    ot_eligible: false,
    sort_order: Object.keys(items).length + 1,
    inventory: extra.inventory ?? [],
  };
}

// Tier ranges: A 50–299, B 300–599, C 600+ (max null)
const paxTiers = (a: number, b: number, c: number, cost: number) => [
  { label: 'A', min: 50, max: 299, rate_sen: a, cost_sen: cost },
  { label: 'B', min: 300, max: 599, rate_sen: b, cost_sen: cost },
  { label: 'C', min: 600, max: null, rate_sen: c, cost_sen: cost },
];

item('DP-NM-A', 'Nasi Minyak Set A (nasi minyak, ayam masak merah, dalca sayur, acar buah, papadom)', 'food', 'per_pax', 'pax', 950, null, {
  tier_basis: 'pax',
  tiers: paxTiers(1800, 1650, 1500, 950),
  aliases: ['nasi minyak', 'set kenduri', 'nasi minyak ayam merah', 'ayam masak merah'],
  companions: [
    { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
    { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
  ],
  inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
});
item('DP-NM-B', 'Nasi Minyak Set B (Set A + daging masak hitam)', 'food', 'per_pax', 'pax', 1200, null, {
  tier_basis: 'pax',
  tiers: paxTiers(2100, 1950, 1800, 1200),
  aliases: ['nasi minyak daging', 'set B', 'daging masak hitam'],
  companions: [
    { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
    { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
  ],
  inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
});
item('DP-NB-A', 'Nasi Briyani Ayam', 'food', 'per_pax', 'pax', 1000, null, {
  tier_basis: 'pax',
  tiers: paxTiers(1900, 1750, 1600, 1000),
  aliases: ['briyani', 'nasi beriani', 'biryani ayam', 'briyani ayam'],
  companions: [
    { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
    { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
  ],
  inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
});
item('DP-NB-K', 'Nasi Briyani Kambing', 'food', 'per_pax', 'pax', 1500, null, {
  tier_basis: 'pax',
  tiers: paxTiers(2600, 2400, 2200, 1500),
  aliases: ['briyani kambing', 'mutton biryani', 'beriani kambing'],
  companions: [
    { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
    { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
  ],
  inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
});
item('DP-AIR', 'Air sirap bandung / teh o ais', 'food', 'per_pax', 'pax', 150, 40, {
  aliases: ['air sirap', 'sirap bandung', 'air', 'drinks', 'teh o ais'],
});
item('DP-DESSERT', 'Pencuci mulut (puding roti / buah potong)', 'food', 'per_pax', 'pax', 200, 80, {
  aliases: ['dessert', 'pencuci mulut', 'puding', 'buah'],
});
item('DP-KUIH', 'Kuih-muih (3 jenis)', 'food', 'per_pax', 'pax', 250, 100, {
  aliases: ['kuih', 'kuih muih', 'kuih-muih'],
});
item('DP-SERVER', 'Pelayan / server (5 jam)', 'service', 'per_unit', 'person', 12000, 8000, {
  aliases: ['server', 'pelayan', 'waiter', 'waitress'],
});
item('DP-BUFFET', 'Set buffet line (chafing dish, meja, skirting)', 'rental', 'flat', 'set', 35000, 12000, {
  aliases: ['buffet line', 'chafing dish', 'meja buffet'],
});
item('DP-KHEMAH', "Khemah 20'×20' + 10 meja + 80 kerusi", 'rental', 'flat', 'set', 85000, 50000, {
  aliases: ['khemah', 'canopy', 'tent', 'kanopi'],
  inventory: [{ inventory_code: 'KHEMAH-SET', basis: 'quantity', qty_per: 1 }],
});
item('DP-PINGGAN', 'Pinggan kaca & cutlery', 'rental', 'per_pax', 'pax', 120, 30, {
  aliases: ['pinggan kaca', 'crockery', 'pinggan mangkuk'],
});
item('DP-DELIVERY', 'Penghantaran (dalam 30 km dari Shah Alam)', 'delivery', 'flat', 'job', 15000, 9000, {
  aliases: ['delivery', 'hantar', 'penghantaran', 'transport'],
  inventory: [{ inventory_code: 'VAN', basis: 'fixed', qty_per: 1 }],
});

export const demoDapurCatalogue: Catalogue = {
  items,
  categoryOrder: { food: 1, service: 2, rental: 3, delivery: 4 },
  categoryLabels: { food: 'Food', service: 'Service', rental: 'Rental', delivery: 'Delivery' },
  gearCategories: ['rental', 'delivery'],
  crewCategories: ['service'],
};

export const demoDapurRules: RuleSet = {
  tax: {
    sst_registered: true,
    label: 'SST',
    rate_bps_by_category: { food: 600, service: 600, rental: 600, delivery: 600 },
    default_rate_bps: 600,
    confirm_note:
      'Demo: F&B 6% applied to the whole catering bill. Whether off-premise catering is F&B is unverified; confirm with an accountant.',
  },
  deposit: { rate_bps: 3000, basis: 'total', round_to_sen: 1 },
  multiDay: null,
  rehearsal: null,
  minimum: { subtotal_sen: 100000, label: 'Minimum order', category: 'food' },
  surcharges: [
    {
      id: 'weekend',
      label: 'Weekend surcharge',
      categories: ['food'],
      bps: 500,
      when: { type: 'weekday', days: [0, 6] },
    },
  ],
  margin: { floor_bps: 3000 },
  overtime: null,
};

export const demoDapurInventory: InventoryItem[] = [
  { code: 'DP-KITCHEN', name: 'Kitchen capacity', unit_label: 'pax/day', quantity_owned: 600, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'KAWAH', name: 'Kawah besar', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'VAN', name: 'Van penghantaran', unit_label: 'vehicle', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'KHEMAH-SET', name: 'Set khemah 20×20', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
];

// "Majlis perkahwinan (Client P)", 2026-12-26, confirmed
export const demoDapurAllocations: Allocation[] = [
  { inventory_code: 'DP-KITCHEN', quantity: 200, start_date: '2026-12-26', end_date: '2026-12-26', booking_label: 'Majlis perkahwinan (Client P)', status: 'confirmed' },
  { inventory_code: 'VAN', quantity: 1, start_date: '2026-12-26', end_date: '2026-12-26', booking_label: 'Majlis perkahwinan (Client P)', status: 'confirmed' },
];
