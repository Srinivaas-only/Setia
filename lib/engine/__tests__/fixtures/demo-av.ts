/**
 * demo-av.ts — Demo AV Co fixture, hand-written exactly from TECH_SPEC §10.1.
 * (scripts/seed.ts later regenerates this from the same source data — B13.)
 * ALL PRICES ARE DEMO VALUES (sen).
 */

import type { Catalogue, RuleSet } from '../../../engine/types';

const items: Catalogue['items'] = {};

function item(
  code: string,
  name: string,
  category: 'equipment' | 'crew' | 'transport',
  unit_type: 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour',
  unit_label: string,
  rate_sen: number,
  cost_sen: number | null,
  extra: Partial<{
    tier_basis: 'quantity' | 'pax' | 'days';
    tiers: { label: string; min: number; max: number | null; rate_sen: number; cost_sen: number | null }[];
    aliases: string[];
    is_package: boolean;
    presets: { id: string; label: string; size?: { width_m: number; height_m: number } }[];
    companions: { code: string; mode: 'per_job' | 'per_unit' | 'per_pax'; qty?: number; ratio?: number }[];
    rehearsal_applicable: boolean;
    ot_eligible: boolean;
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
    is_package: extra.is_package ?? false,
    presets: extra.presets ?? [],
    companions: extra.companions ?? [],
    rehearsal_applicable: extra.rehearsal_applicable ?? true,
    ot_eligible: extra.ot_eligible ?? false,
    sort_order: Object.keys(items).length + 1,
    inventory: extra.inventory ?? [],
  };
}

// ---- Equipment (rates RM -> sen, cost RM -> sen) ----
item(
  'SND-LA-PKG', 'Line array sound package', 'equipment', 'per_day', 'package',
  0, null,
  {
    is_package: true,
    tier_basis: 'pax',
    tiers: [
      { label: 'A', min: 1, max: 300, rate_sen: 350000, cost_sen: 60000 },
      { label: 'B', min: 301, max: 800, rate_sen: 650000, cost_sen: 100000 },
      { label: 'C', min: 801, max: 2000, rate_sen: 1200000, cost_sen: 180000 },
      { label: 'D', min: 2001, max: null, rate_sen: 1800000, cost_sen: 280000 },
    ],
    aliases: ['big concert sound', 'concert sound', 'line array', 'PA system', 'full PA', 'sound besar', 'sistem bunyi', 'sound system'],
    companions: [
      { code: 'CON-AUD', mode: 'per_job', qty: 1 },
      { code: 'CRW-AUDIO', mode: 'per_job', qty: 2 },
      { code: 'CRW-CHIEF', mode: 'per_job', qty: 1 },
      { code: 'CRW-HAND', mode: 'per_job', qty: 8 },
      { code: 'PWR-GEN', mode: 'per_job', qty: 1 },
      { code: 'TRN-5T', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'LA-SYS', basis: 'fixed', qty_per: 1 }],
  },
);
item('SND-SPK-PKG', 'Conference speaker package (2 tops, small mixer, 1 tech-ready)', 'equipment', 'per_day', 'package', 120000, 15000, {
  is_package: true,
  aliases: ['simple sound', 'sound simple', 'speaker kecil', 'small PA', 'sound for talk', 'PA kecil'],
  companions: [{ code: 'CRW-AUDIO', mode: 'per_job', qty: 1 }],
  inventory: [{ inventory_code: 'SPK-SYS', basis: 'fixed', qty_per: 1 }],
});
item('MIC-WL-HH', 'Wireless handheld mic', 'equipment', 'per_day', 'pcs', 15000, 1000, {
  aliases: ['wireless mic', 'handheld', 'wireless handheld', 'cordless mic', 'mic tangan', 'mic wireless'],
  companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
  inventory: [{ inventory_code: 'MIC-HH', basis: 'quantity', qty_per: 1 }],
});
item('MIC-WL-LAP', 'Wireless lapel mic', 'equipment', 'per_day', 'pcs', 15000, 1000, {
  aliases: ['lapel', 'clip-on mic', 'collar mic', 'mic kolar', 'lavalier'],
  companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
  inventory: [{ inventory_code: 'MIC-LAP', basis: 'quantity', qty_per: 1 }],
});
item('MIC-HEADSET', 'Wireless headset mic', 'equipment', 'per_day', 'pcs', 18000, 1200, {
  aliases: ['headset mic', 'headmic', 'mic kepala'],
  companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
  inventory: [{ inventory_code: 'MIC-HS', basis: 'quantity', qty_per: 1 }],
});
item('RF-COORD', 'Wireless frequency coordination', 'equipment', 'flat', 'job', 50000, 0, {});
item('CON-AUD', 'Digital audio console (FOH)', 'equipment', 'per_day', 'pcs', 180000, 15000, {
  aliases: ['mixer', 'console', 'mixing desk', 'FOH desk', 'audio console'],
  inventory: [{ inventory_code: 'CON-AUD', basis: 'quantity', qty_per: 1 }],
});
item('SND-MON', 'Stage monitor wedge', 'equipment', 'per_day', 'pcs', 12000, 800, {
  aliases: ['monitor', 'wedge', 'foldback', 'monitor speaker'],
  inventory: [{ inventory_code: 'SND-MON', basis: 'quantity', qty_per: 1 }],
});
item('LX-MH', 'Moving head (beam/spot)', 'equipment', 'per_day', 'pcs', 35000, 4000, {
  aliases: ['moving light', 'moving head', 'beam light', 'sharpy', 'lampu bergerak', 'moving lights'],
  companions: [
    { code: 'CON-LX', mode: 'per_job', qty: 1 },
    { code: 'CRW-LX', mode: 'per_job', qty: 2 },
    { code: 'RIG-TRUSS', mode: 'per_job', qty: 1 },
  ],
  inventory: [{ inventory_code: 'LX-MH', basis: 'quantity', qty_per: 1 }],
});
item('LX-WASH', 'LED wash / par light', 'equipment', 'per_day', 'pcs', 6000, 500, {
  aliases: ['wash light', 'par light', 'uplight', 'par can', 'lampu warna'],
  presets: [
    { id: 'p12', label: '12 — small ballroom' },
    { id: 'p24', label: '24 — full ballroom' },
  ],
  inventory: [{ inventory_code: 'LX-WASH', basis: 'quantity', qty_per: 1 }],
});
item('LX-FS', 'Follow-spot', 'equipment', 'per_day', 'pcs', 60000, 5000, {
  aliases: ['follow spot', 'followspot', 'spotlight ikut', 'spot light ikut orang'],
  companions: [{ code: 'CRW-FS', mode: 'per_unit', qty: 1 }],
  inventory: [{ inventory_code: 'LX-FS', basis: 'quantity', qty_per: 1 }],
});
item('CON-LX', 'Lighting console', 'equipment', 'per_day', 'pcs', 150000, 12000, {
  aliases: ['lighting desk', 'lighting console', 'grandMA'],
  inventory: [{ inventory_code: 'CON-LX', basis: 'quantity', qty_per: 1 }],
});
item('LX-HAZE', 'Hazer', 'equipment', 'per_day', 'pcs', 25000, 2000, {
  aliases: ['smoke machine', 'hazer', 'haze', 'asap'],
  inventory: [{ inventory_code: 'LX-HAZE', basis: 'quantity', qty_per: 1 }],
});
item('LED-P39', 'LED wall P3.9 indoor (fine pitch)', 'equipment', 'per_day', 'sqm', 0, null, {
  tier_basis: 'quantity',
  tiers: [
    { label: 'A', min: 1, max: 20, rate_sen: 25000, cost_sen: 2500 },
    { label: 'B', min: 21, max: 50, rate_sen: 22000, cost_sen: 2500 },
    { label: 'C', min: 51, max: null, rate_sen: 20000, cost_sen: 2500 },
  ],
  aliases: ['P3.9', 'fine LED', 'LED halus', 'fine pitch LED'],
  companions: [
    { code: 'VID-PROC', mode: 'per_job', qty: 1 },
    { code: 'CRW-LED', mode: 'per_job', qty: 2 },
  ],
  inventory: [{ inventory_code: 'LED-P39', basis: 'quantity', qty_per: 1 }],
});
item('LED-P48', 'LED wall P4.8', 'equipment', 'per_day', 'sqm', 0, null, {
  tier_basis: 'quantity',
  tiers: [
    { label: 'A', min: 1, max: 20, rate_sen: 18000, cost_sen: 2000 },
    { label: 'B', min: 21, max: 50, rate_sen: 15000, cost_sen: 2000 },
    { label: 'C', min: 51, max: null, rate_sen: 13000, cost_sen: 2000 },
  ],
  aliases: ['LED screen', 'LED wall', 'big LED', 'LED besar', 'skrin LED', 'LED backdrop', 'video wall'],
  presets: [
    { id: 'std', label: 'Standard 6m × 3.5m backdrop', size: { width_m: 6, height_m: 3.5 } },
    { id: 'wide', label: 'Widescreen 10m × 3.5m', size: { width_m: 10, height_m: 3.5 } },
  ],
  companions: [
    { code: 'VID-PROC', mode: 'per_job', qty: 1 },
    { code: 'CRW-LED', mode: 'per_job', qty: 2 },
  ],
  inventory: [{ inventory_code: 'LED-P48', basis: 'quantity', qty_per: 1 }],
});
item('VID-PROC', 'LED processor & video switcher', 'equipment', 'per_day', 'set', 135000, 10000, {
  aliases: ['video switcher', 'processor', 'switcher'],
  inventory: [{ inventory_code: 'VID-PROC', basis: 'quantity', qty_per: 1 }],
});
item('VID-PROJ', 'Projector 6K lumens + 120" screen', 'equipment', 'per_day', 'set', 90000, 8000, {
  is_package: true,
  aliases: ['projector', 'projektor', 'projector dengan skrin', 'screen projector'],
  inventory: [{ inventory_code: 'VID-PROJ', basis: 'quantity', qty_per: 1 }],
});
item('RIG-TRUSS', 'Truss & rigging package (up to 12 m span)', 'equipment', 'flat', 'job', 380000, 90000, {
  aliases: ['truss', 'rigging', 'goal post truss'],
  inventory: [{ inventory_code: 'TRUSS-SET', basis: 'fixed', qty_per: 1 }],
});
item('PWR-GEN', '100 kVA silent generator (incl. 10 h diesel)', 'equipment', 'per_day', 'unit', 310000, 190000, {
  aliases: ['genset', 'generator', 'power backup'],
  // PWR-GEN is always hired from a partner; it has no inventory link.
});

// ---- Crew ----
item('CRW-AUDIO', 'Sound engineer', 'crew', 'per_day', 'person', 80000, 55000, { ot_eligible: true });
item('CRW-LX', 'Lighting operator', 'crew', 'per_day', 'person', 70000, 48000, { ot_eligible: true });
item('CRW-LED', 'LED / video technician', 'crew', 'per_day', 'person', 60000, 40000, { ot_eligible: true });
item('CRW-FS', 'Follow-spot operator', 'crew', 'per_day', 'person', 30000, 20000, { ot_eligible: true });
item('CRW-HAND', 'Stagehand / rigger', 'crew', 'per_day', 'person', 25000, 15000, { rehearsal_applicable: false });
item('CRW-CHIEF', 'Crew chief / project manager', 'crew', 'per_day', 'person', 60000, 42000, { ot_eligible: true });
item('CRW-OT', 'Crew overtime', 'crew', 'per_hour', 'crew-hour', 6000, 4500, { rehearsal_applicable: false });

// ---- Transport ----
item('TRN-5T', '5-ton truck delivery & collection (Klang Valley)', 'transport', 'flat', 'job', 200000, 120000, {
  rehearsal_applicable: false,
  inventory: [{ inventory_code: 'TRUCK-5T', basis: 'fixed', qty_per: 1 }],
});
item('TRN-3T', '3-ton lorry on standby', 'transport', 'per_day', 'vehicle', 80000, 50000, {
  rehearsal_applicable: false,
  aliases: ['lorry', 'lori', '3 ton', 'standby lorry', 'lori standby'],
  inventory: [{ inventory_code: 'LORRY-3T', basis: 'quantity', qty_per: 1 }],
});
item('TRN-KM', 'Outstation mileage', 'transport', 'per_unit', 'km', 400, 250, {
  rehearsal_applicable: false,
  aliases: ['mileage', 'outstation travel'],
});

export const demoAVCatalogue: Catalogue = {
  items,
  categoryOrder: { equipment: 1, crew: 2, transport: 3 },
  categoryLabels: { equipment: 'Equipment', crew: 'Crew', transport: 'Transport' },
  gearCategories: ['equipment', 'transport'],
  crewCategories: ['crew'],
};

export const demoAVRules: RuleSet = {
  tax: {
    sst_registered: true,
    label: 'SST',
    rate_bps_by_category: { equipment: 600, crew: 800, transport: 800 },
    default_rate_bps: 800,
    confirm_note:
      'Demo rates. Rental of equipment 6% (from 1 Jan 2026), services 8%. Confirm with TSL / accountant.',
  },
  deposit: { rate_bps: 5000, basis: 'subtotal', round_to_sen: 1 },
  multiDay: {
    categories: ['equipment'],
    tiers: [
      { min_days: 2, bps: 1000 },
      { min_days: 3, bps: 1500 },
    ],
  },
  rehearsal: {
    by_category: { equipment: 5000, crew: 10000 },
    placement: 'before_show',
  },
  minimum: { subtotal_sen: 150000, label: 'Minimum charge', category: 'equipment' },
  surcharges: [
    {
      id: 'outstation',
      label: 'Outstation (outside Klang Valley)',
      categories: ['equipment', 'crew'],
      bps: 1000,
      when: { type: 'flag', flag: 'outstation' },
    },
  ],
  margin: { floor_bps: 2500 },
  overtime: { crew_day_hours: 10, ot_item_code: 'CRW-OT', ot_cost_per_hour_sen: 4500 },
};

export type InventoryItem = {
  code: string;
  name: string;
  unit_label: string;
  quantity_owned: number;
  subrent_cost_sen: number | null;
  subrent_label: string | null;
  tight_threshold_bps: number;
};

export const demoAVInventory: InventoryItem[] = [
  { code: 'LA-SYS', name: 'Line array system', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: 150000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'SPK-SYS', name: 'Conference speaker set', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: 20000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-HH', name: 'Wireless handheld mic', unit_label: 'pcs', quantity_owned: 16, subrent_cost_sen: 3000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-LAP', name: 'Wireless lapel mic', unit_label: 'pcs', quantity_owned: 8, subrent_cost_sen: 3000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-HS', name: 'Wireless headset mic', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: 3500, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'CON-AUD', name: 'Digital audio console', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: 60000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'SND-MON', name: 'Monitor wedge', unit_label: 'pcs', quantity_owned: 12, subrent_cost_sen: 2500, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-MH', name: 'Moving head', unit_label: 'pcs', quantity_owned: 16, subrent_cost_sen: 18000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-WASH', name: 'LED wash / par', unit_label: 'pcs', quantity_owned: 48, subrent_cost_sen: 1500, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-FS', name: 'Follow-spot', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: 25000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'CON-LX', name: 'Lighting console', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: 50000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-HAZE', name: 'Hazer', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: 6000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LED-P39', name: 'LED P3.9 panels', unit_label: 'sqm', quantity_owned: 24, subrent_cost_sen: 8000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LED-P48', name: 'LED P4.8 panels', unit_label: 'sqm', quantity_owned: 48, subrent_cost_sen: 6000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'VID-PROC', name: 'LED processor / switcher', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: 40000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'VID-PROJ', name: 'Projector + screen', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: 30000, subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'TRUSS-SET', name: 'Truss & rigging set', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'TRUCK-5T', name: '5-ton truck', unit_label: 'vehicle', quantity_owned: 1, subrent_cost_sen: 90000, subrent_label: 'Lorry hire partner', tight_threshold_bps: 1000 },
  { code: 'LORRY-3T', name: '3-ton lorry', unit_label: 'vehicle', quantity_owned: 1, subrent_cost_sen: 45000, subrent_label: 'Lorry hire partner', tight_threshold_bps: 1000 },
];

export type Allocation = {
  inventory_code: string;
  quantity: number;
  start_date: string;
  end_date: string;
  booking_label: string;
  status: 'tentative' | 'confirmed';
};

// Existing bookings (status confirmed, job_id null, source seed) — TECH §10.1
export const demoAVAllocations: Allocation[] = [
  // "KLCC corporate gala (Client K)", 2026-12-19 -> 2026-12-19
  { inventory_code: 'LX-MH', quantity: 12, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'KLCC corporate gala (Client K)', status: 'confirmed' },
  { inventory_code: 'CON-LX', quantity: 1, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'KLCC corporate gala (Client K)', status: 'confirmed' },
  { inventory_code: 'MIC-HH', quantity: 8, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'KLCC corporate gala (Client K)', status: 'confirmed' },
  { inventory_code: 'LA-SYS', quantity: 1, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'KLCC corporate gala (Client K)', status: 'confirmed' },
  { inventory_code: 'LED-P48', quantity: 21, start_date: '2026-12-19', end_date: '2026-12-19', booking_label: 'KLCC corporate gala (Client K)', status: 'confirmed' },
  // "Shah Alam wedding (Client W)", 2026-12-12 -> 2026-12-13
  { inventory_code: 'LX-MH', quantity: 4, start_date: '2026-12-12', end_date: '2026-12-13', booking_label: 'Shah Alam wedding (Client W)', status: 'confirmed' },
  { inventory_code: 'CON-AUD', quantity: 1, start_date: '2026-12-12', end_date: '2026-12-13', booking_label: 'Shah Alam wedding (Client W)', status: 'confirmed' },
  { inventory_code: 'LED-P39', quantity: 24, start_date: '2026-12-12', end_date: '2026-12-13', booking_label: 'Shah Alam wedding (Client W)', status: 'confirmed' },
  { inventory_code: 'SPK-SYS', quantity: 1, start_date: '2026-12-12', end_date: '2026-12-13', booking_label: 'Shah Alam wedding (Client W)', status: 'confirmed' },
  { inventory_code: 'MIC-HH', quantity: 4, start_date: '2026-12-12', end_date: '2026-12-13', booking_label: 'Shah Alam wedding (Client W)', status: 'confirmed' },
];
