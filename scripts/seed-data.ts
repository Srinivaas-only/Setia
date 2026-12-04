/**
 * seed-data.ts — the single source of truth for Setia demo data (B13).
 * TECH_SPEC §10.1 (Demo AV Co) + §10.2 (Demo Dapur) + TSL shell workspace.
 * ALL PRICES ARE DEMO VALUES. Source values are in RM (as printed in the spec);
 * this module converts to integer sen (money rule: never floats).
 *
 * Consumers:
 *  - scripts/seed.ts        (DB insert + supabase/seed.sql generation)
 *  - pnpm seed:fixtures     (regenerates lib/engine/__tests__/fixtures/*.ts)
 *
 * Money rule reminder: this file only converts RM → sen via rm(); percentages
 * are basis points (bps) everywhere.
 */

// ---------------------------------------------------------------- rm → sen
const rm = (rmValue: number): number => Math.round(rmValue * 100);

// ---------------------------------------------------------------- shared types
export type SeedTier = {
  label: string;
  min: number;
  max: number | null;
  rate_sen: number;
  cost_sen: number | null;
};
export type SeedPreset = {
  id: string;
  label: string;
  size?: { width_m: number; height_m: number };
};
export type SeedCompanion = {
  code: string;
  mode: 'per_job' | 'per_unit' | 'per_pax';
  qty?: number;
  ratio?: number;
};
export type SeedInventoryLink = {
  inventory_code: string;
  basis: 'quantity' | 'pax' | 'fixed';
  qty_per: number;
};

export type SeedItem = {
  code: string;
  name: string;
  category: string;
  unit_type: 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour';
  unit_label: string;
  rate_sen: number;
  cost_sen: number | null;
  tier_basis: 'quantity' | 'pax' | 'days' | null;
  tiers: SeedTier[];
  aliases: string[];
  is_package: boolean;
  presets: SeedPreset[];
  companions: SeedCompanion[];
  rehearsal_applicable: boolean;
  ot_eligible: boolean;
  inventory: SeedInventoryLink[];
};

export type SeedInventoryItem = {
  code: string;
  name: string;
  unit_label: string;
  quantity_owned: number;
  subrent_cost_sen: number | null;
  subrent_label: string | null;
  tight_threshold_bps: number;
};

export type SeedBooking = {
  label: string;
  start_date: string;
  end_date: string;
  status: 'confirmed';
  allocations: { inventory_code: string; quantity: number }[];
};

export type SeedWorkspace = {
  slug: string;
  name: string;
  vertical: 'av' | 'catering';
  is_demo: boolean;
  data_source: 'seed' | 'real_user';
  brand: Record<string, unknown>;
  config: Record<string, unknown>;
  tone: Record<string, unknown>;
  rate_card_name: string;
  items: SeedItem[];
  rules: { kind: string; name: string; params: Record<string, unknown> }[];
  inventory: SeedInventoryItem[];
  bookings: SeedBooking[];
};

// ================================================================ Demo AV Co
const avItem = (
  code: string,
  name: string,
  category: 'equipment' | 'crew' | 'transport' | 'food' | 'service' | 'rental' | 'delivery',
  unit_type: 'per_day' | 'per_unit' | 'per_pax' | 'flat' | 'per_hour',
  unit_label: string,
  rateRM: number | null,
  costRM: number | null,
  extra: Partial<Omit<SeedItem, 'code' | 'name' | 'category' | 'unit_type' | 'unit_label'>> = {},
): SeedItem => ({
  code,
  name,
  category,
  unit_type,
  unit_label,
  rate_sen: rateRM === null ? 0 : rm(rateRM),
  cost_sen: costRM === null ? null : rm(costRM),
  tier_basis: extra.tier_basis ?? null,
  tiers: extra.tiers ?? [],
  aliases: extra.aliases ?? [],
  is_package: extra.is_package ?? false,
  presets: extra.presets ?? [],
  companions: extra.companions ?? [],
  rehearsal_applicable: extra.rehearsal_applicable ?? true,
  ot_eligible: extra.ot_eligible ?? false,
  inventory: extra.inventory ?? [],
});

const demoAVItems: SeedItem[] = [
  // ---- Equipment ----
  avItem('SND-LA-PKG', 'Line array sound package', 'equipment', 'per_day', 'package', null, null, {
    is_package: true,
    tier_basis: 'pax',
    tiers: [
      { label: 'A', min: 1, max: 300, rate_sen: rm(3500), cost_sen: rm(600) },
      { label: 'B', min: 301, max: 800, rate_sen: rm(6500), cost_sen: rm(1000) },
      { label: 'C', min: 801, max: 2000, rate_sen: rm(12000), cost_sen: rm(1800) },
      { label: 'D', min: 2001, max: null, rate_sen: rm(18000), cost_sen: rm(2800) },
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
  }),
  avItem('SND-SPK-PKG', 'Conference speaker package (2 tops, small mixer, 1 tech-ready)', 'equipment', 'per_day', 'package', 1200, 150, {
    is_package: true,
    aliases: ['simple sound', 'sound simple', 'speaker kecil', 'small PA', 'sound for talk', 'PA kecil'],
    companions: [{ code: 'CRW-AUDIO', mode: 'per_job', qty: 1 }],
    inventory: [{ inventory_code: 'SPK-SYS', basis: 'fixed', qty_per: 1 }],
  }),
  avItem('MIC-WL-HH', 'Wireless handheld mic', 'equipment', 'per_day', 'pcs', 150, 10, {
    aliases: ['wireless mic', 'handheld', 'wireless handheld', 'cordless mic', 'mic tangan', 'mic wireless'],
    companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
    inventory: [{ inventory_code: 'MIC-HH', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('MIC-WL-LAP', 'Wireless lapel mic', 'equipment', 'per_day', 'pcs', 150, 10, {
    aliases: ['lapel', 'clip-on mic', 'collar mic', 'mic kolar', 'lavalier'],
    companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
    inventory: [{ inventory_code: 'MIC-LAP', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('MIC-HEADSET', 'Wireless headset mic', 'equipment', 'per_day', 'pcs', 180, 12, {
    aliases: ['headset mic', 'headmic', 'mic kepala'],
    companions: [{ code: 'RF-COORD', mode: 'per_job', qty: 1 }],
    inventory: [{ inventory_code: 'MIC-HS', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('RF-COORD', 'Wireless frequency coordination', 'equipment', 'flat', 'job', 500, 0, {}),
  avItem('CON-AUD', 'Digital audio console (FOH)', 'equipment', 'per_day', 'pcs', 1800, 150, {
    aliases: ['mixer', 'console', 'mixing desk', 'FOH desk', 'audio console'],
    inventory: [{ inventory_code: 'CON-AUD', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('SND-MON', 'Stage monitor wedge', 'equipment', 'per_day', 'pcs', 120, 8, {
    aliases: ['monitor', 'wedge', 'foldback', 'monitor speaker'],
    inventory: [{ inventory_code: 'SND-MON', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LX-MH', 'Moving head (beam/spot)', 'equipment', 'per_day', 'pcs', 350, 40, {
    aliases: ['moving light', 'moving head', 'beam light', 'sharpy', 'lampu bergerak', 'moving lights'],
    companions: [
      { code: 'CON-LX', mode: 'per_job', qty: 1 },
      { code: 'CRW-LX', mode: 'per_job', qty: 2 },
      { code: 'RIG-TRUSS', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'LX-MH', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LX-WASH', 'LED wash / par light', 'equipment', 'per_day', 'pcs', 60, 5, {
    aliases: ['wash light', 'par light', 'uplight', 'par can', 'lampu warna'],
    presets: [
      { id: 'p12', label: '12 — small ballroom' },
      { id: 'p24', label: '24 — full ballroom' },
    ],
    inventory: [{ inventory_code: 'LX-WASH', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LX-FS', 'Follow-spot', 'equipment', 'per_day', 'pcs', 600, 50, {
    aliases: ['follow spot', 'followspot', 'spotlight ikut', 'spot light ikut orang'],
    companions: [{ code: 'CRW-FS', mode: 'per_unit', qty: 1 }],
    inventory: [{ inventory_code: 'LX-FS', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('CON-LX', 'Lighting console', 'equipment', 'per_day', 'pcs', 1500, 120, {
    aliases: ['lighting desk', 'lighting console', 'grandMA'],
    inventory: [{ inventory_code: 'CON-LX', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LX-HAZE', 'Hazer', 'equipment', 'per_day', 'pcs', 250, 20, {
    aliases: ['smoke machine', 'hazer', 'haze', 'asap'],
    inventory: [{ inventory_code: 'LX-HAZE', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LED-P39', 'LED wall P3.9 indoor (fine pitch)', 'equipment', 'per_day', 'sqm', null, null, {
    tier_basis: 'quantity',
    tiers: [
      { label: 'A', min: 1, max: 20, rate_sen: rm(250), cost_sen: rm(25) },
      { label: 'B', min: 21, max: 50, rate_sen: rm(220), cost_sen: rm(25) },
      { label: 'C', min: 51, max: null, rate_sen: rm(200), cost_sen: rm(25) },
    ],
    aliases: ['P3.9', 'fine LED', 'LED halus', 'fine pitch LED'],
    companions: [
      { code: 'VID-PROC', mode: 'per_job', qty: 1 },
      { code: 'CRW-LED', mode: 'per_job', qty: 2 },
    ],
    inventory: [{ inventory_code: 'LED-P39', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('LED-P48', 'LED wall P4.8', 'equipment', 'per_day', 'sqm', null, null, {
    tier_basis: 'quantity',
    tiers: [
      { label: 'A', min: 1, max: 20, rate_sen: rm(180), cost_sen: rm(20) },
      { label: 'B', min: 21, max: 50, rate_sen: rm(150), cost_sen: rm(20) },
      { label: 'C', min: 51, max: null, rate_sen: rm(130), cost_sen: rm(20) },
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
  }),
  avItem('VID-PROC', 'LED processor & video switcher', 'equipment', 'per_day', 'set', 1350, 100, {
    aliases: ['video switcher', 'processor', 'switcher'],
    inventory: [{ inventory_code: 'VID-PROC', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('VID-PROJ', 'Projector 6K lumens + 120" screen', 'equipment', 'per_day', 'set', 900, 80, {
    is_package: true,
    aliases: ['projector', 'projektor', 'projector dengan skrin', 'screen projector'],
    inventory: [{ inventory_code: 'VID-PROJ', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('RIG-TRUSS', 'Truss & rigging package (up to 12 m span)', 'equipment', 'flat', 'job', 3800, 900, {
    aliases: ['truss', 'rigging', 'goal post truss'],
    inventory: [{ inventory_code: 'TRUSS-SET', basis: 'fixed', qty_per: 1 }],
  }),
  avItem('PWR-GEN', '100 kVA silent generator (incl. 10 h diesel)', 'equipment', 'per_day', 'unit', 3100, 1900, {
    aliases: ['genset', 'generator', 'power backup'],
    // PWR-GEN is always hired from a partner; it has no inventory link.
  }),
  // ---- Crew ----
  avItem('CRW-AUDIO', 'Sound engineer', 'crew', 'per_day', 'person', 800, 550, { ot_eligible: true }),
  avItem('CRW-LX', 'Lighting operator', 'crew', 'per_day', 'person', 700, 480, { ot_eligible: true }),
  avItem('CRW-LED', 'LED / video technician', 'crew', 'per_day', 'person', 600, 400, { ot_eligible: true }),
  avItem('CRW-FS', 'Follow-spot operator', 'crew', 'per_day', 'person', 300, 200, { ot_eligible: true }),
  avItem('CRW-HAND', 'Stagehand / rigger', 'crew', 'per_day', 'person', 250, 150, { rehearsal_applicable: false }),
  avItem('CRW-CHIEF', 'Crew chief / project manager', 'crew', 'per_day', 'person', 600, 420, { ot_eligible: true }),
  avItem('CRW-OT', 'Crew overtime', 'crew', 'per_hour', 'crew-hour', 60, 45, { rehearsal_applicable: false }),
  // ---- Transport ----
  avItem('TRN-5T', '5-ton truck delivery & collection (Klang Valley)', 'transport', 'flat', 'job', 2000, 1200, {
    rehearsal_applicable: false,
    inventory: [{ inventory_code: 'TRUCK-5T', basis: 'fixed', qty_per: 1 }],
  }),
  avItem('TRN-3T', '3-ton lorry on standby', 'transport', 'per_day', 'vehicle', 800, 500, {
    rehearsal_applicable: false,
    aliases: ['lorry', 'lori', '3 ton', 'standby lorry', 'lori standby'],
    inventory: [{ inventory_code: 'LORRY-3T', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('TRN-KM', 'Outstation mileage', 'transport', 'per_unit', 'km', 4, 2.5, {
    rehearsal_applicable: false,
    aliases: ['mileage', 'outstation travel'],
  }),
];

const demoAVRules: { kind: string; name: string; params: Record<string, unknown> }[] = [
  {
    kind: 'tax',
    name: 'SST (per category)',
    params: {
      sst_registered: true,
      label: 'SST',
      rate_bps_by_category: { equipment: 600, crew: 800, transport: 800 },
      default_rate_bps: 800,
      confirm_note: 'Demo rates. Rental of equipment 6% (from 1 Jan 2026), services 8%. Confirm with TSL / accountant.',
    },
  },
  { kind: 'deposit', name: '50% deposit (pre-SST subtotal)', params: { rate_bps: 5000, basis: 'subtotal', round_to_sen: 1 } },
  {
    kind: 'multi_day_discount',
    name: 'Multi-day equipment discount',
    params: { categories: ['equipment'], tiers: [{ min_days: 2, bps: 1000 }, { min_days: 3, bps: 1500 }] },
  },
  { kind: 'rehearsal_day', name: 'Rehearsal: 50% equipment, full crew', params: { by_category: { equipment: 5000, crew: 10000 }, placement: 'before_show' } },
  { kind: 'minimum_charge', name: 'Minimum job', params: { subtotal_sen: rm(1500), label: 'Minimum charge', category: 'equipment' } },
  {
    kind: 'surcharge',
    name: 'Outstation',
    params: { id: 'outstation', label: 'Outstation (outside Klang Valley)', categories: ['equipment', 'crew'], bps: 1000, when: { type: 'flag', flag: 'outstation' } },
  },
  { kind: 'margin_guardrail', name: 'Margin floor', params: { floor_bps: 2500 } },
  { kind: 'overtime', name: 'Crew overtime', params: { crew_day_hours: 10, ot_item_code: 'CRW-OT', ot_cost_per_hour_sen: rm(45) } },
];

const demoAVInventory: SeedInventoryItem[] = [
  { code: 'LA-SYS', name: 'Line array system', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: rm(1500), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'SPK-SYS', name: 'Conference speaker set', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: rm(200), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-HH', name: 'Wireless handheld mic', unit_label: 'pcs', quantity_owned: 16, subrent_cost_sen: rm(30), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-LAP', name: 'Wireless lapel mic', unit_label: 'pcs', quantity_owned: 8, subrent_cost_sen: rm(30), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'MIC-HS', name: 'Wireless headset mic', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: rm(35), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'CON-AUD', name: 'Digital audio console', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: rm(600), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'SND-MON', name: 'Monitor wedge', unit_label: 'pcs', quantity_owned: 12, subrent_cost_sen: rm(25), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-MH', name: 'Moving head', unit_label: 'pcs', quantity_owned: 16, subrent_cost_sen: rm(180), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-WASH', name: 'LED wash / par', unit_label: 'pcs', quantity_owned: 48, subrent_cost_sen: rm(15), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-FS', name: 'Follow-spot', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: rm(250), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'CON-LX', name: 'Lighting console', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: rm(500), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LX-HAZE', name: 'Hazer', unit_label: 'pcs', quantity_owned: 4, subrent_cost_sen: rm(60), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LED-P39', name: 'LED P3.9 panels', unit_label: 'sqm', quantity_owned: 24, subrent_cost_sen: rm(80), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'LED-P48', name: 'LED P4.8 panels', unit_label: 'sqm', quantity_owned: 48, subrent_cost_sen: rm(60), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'VID-PROC', name: 'LED processor / switcher', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: rm(400), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'VID-PROJ', name: 'Projector + screen', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: rm(300), subrent_label: 'Partner rental (KL)', tight_threshold_bps: 1000 },
  { code: 'TRUSS-SET', name: 'Truss & rigging set', unit_label: 'set', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'TRUCK-5T', name: '5-ton truck', unit_label: 'vehicle', quantity_owned: 1, subrent_cost_sen: rm(900), subrent_label: 'Lorry hire partner', tight_threshold_bps: 1000 },
  { code: 'LORRY-3T', name: '3-ton lorry', unit_label: 'vehicle', quantity_owned: 1, subrent_cost_sen: rm(450), subrent_label: 'Lorry hire partner', tight_threshold_bps: 1000 },
];

const demoAVBookings: SeedBooking[] = [
  {
    label: 'KLCC corporate gala (Client K)',
    start_date: '2026-12-19',
    end_date: '2026-12-19',
    status: 'confirmed',
    allocations: [
      { inventory_code: 'LX-MH', quantity: 12 },
      { inventory_code: 'CON-LX', quantity: 1 },
      { inventory_code: 'MIC-HH', quantity: 8 },
      { inventory_code: 'LA-SYS', quantity: 1 },
      { inventory_code: 'LED-P48', quantity: 21 },
    ],
  },
  {
    label: 'Shah Alam wedding (Client W)',
    start_date: '2026-12-12',
    end_date: '2026-12-13',
    status: 'confirmed',
    allocations: [
      { inventory_code: 'LX-MH', quantity: 4 },
      { inventory_code: 'CON-AUD', quantity: 1 },
      { inventory_code: 'LED-P39', quantity: 24 },
      { inventory_code: 'SPK-SYS', quantity: 1 },
      { inventory_code: 'MIC-HH', quantity: 4 },
    ],
  },
];

const avConfigTemplate = {
  vertical_label: 'live event AV production (sound, lighting, LED)',
  labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
  categories: [
    { key: 'equipment', label: 'Equipment', label_ms: 'Peralatan', order: 1, gear_list: true },
    { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 2, crew_list: true },
    { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 3, gear_list: true },
  ],
  required_fields: ['show_dates'],
  extraction_hints: [
    'PA = sound system', 'FOH = front-of-house mixing console', 'lapel = clip-on mic = mic kolar',
    'moving light = moving head = sharpy', 'follow spot = spot light ikut orang', 'LED backdrop = LED wall behind stage',
    'lampu = light', 'mik = mic', 'lori = lorry', 'skrin = screen', 'orang = pax', 'tetamu = pax',
    'walk-in = VIP entrance moment', 'rehearsal = raptai',
  ],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'before_show',
  pdf: {
    show_explanations: true,
    language: 'en',
    terms: ['Prices valid 14 days.', 'Load-in times to be confirmed 3 days before the show.', 'Payment details will be sent separately.'],
  },
  baseline: null,
};

export const demoAVWorkspace: SeedWorkspace = {
  slug: 'demo-av',
  name: 'Demo AV Co',
  vertical: 'av',
  is_demo: true,
  data_source: 'seed',
  brand: {
    primary_hex: '#0F172A',
    accent_hex: '#F59E0B',
    address_line: 'Shah Alam, Selangor (demo)',
    footer_note: 'Demo company — illustrative prices',
  },
  config: avConfigTemplate,
  tone: {
    default_language: 'mixed',
    sign_off: 'Thanks bro — Demo AV Co',
    mirror_client_language: true,
    sample_replies: [
      'Hi bro, quote attached for the MITEC dinner. Total includes SST. 50% deposit to lock the date. Anything to change just let me know.',
      'Salam, sebut harga dah siap. Deposit 50% untuk sahkan tarikh. Apa-apa perubahan bagitahu je.',
    ],
  },
  rate_card_name: 'Demo AV Co 2026',
  items: demoAVItems,
  rules: demoAVRules,
  inventory: demoAVInventory,
  bookings: demoAVBookings,
};

// ================================================================ Demo Dapur
const paxTiers = (a: number, b: number, c: number, cost: number): SeedTier[] => [
  { label: 'A', min: 50, max: 299, rate_sen: rm(a), cost_sen: rm(cost) },
  { label: 'B', min: 300, max: 599, rate_sen: rm(b), cost_sen: rm(cost) },
  { label: 'C', min: 600, max: null, rate_sen: rm(c), cost_sen: rm(cost) },
];

const demoDapurItems: SeedItem[] = [
  avItem('DP-NM-A', 'Nasi Minyak Set A (nasi minyak, ayam masak merah, dalca sayur, acar buah, papadom)', 'food', 'per_pax', 'pax', null, 9.5, {
    tier_basis: 'pax',
    tiers: paxTiers(18, 16.5, 15, 9.5),
    aliases: ['nasi minyak', 'set kenduri', 'nasi minyak ayam merah', 'ayam masak merah'],
    companions: [
      { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
      { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
  }),
  avItem('DP-NM-B', 'Nasi Minyak Set B (Set A + daging masak hitam)', 'food', 'per_pax', 'pax', null, 12, {
    tier_basis: 'pax',
    tiers: paxTiers(21, 19.5, 18, 12),
    aliases: ['nasi minyak daging', 'set B', 'daging masak hitam'],
    companions: [
      { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
      { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
  }),
  avItem('DP-NB-A', 'Nasi Briyani Ayam', 'food', 'per_pax', 'pax', null, 10, {
    tier_basis: 'pax',
    tiers: paxTiers(19, 17.5, 16, 10),
    aliases: ['briyani', 'nasi beriani', 'biryani ayam', 'briyani ayam'],
    companions: [
      { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
      { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
  }),
  avItem('DP-NB-K', 'Nasi Briyani Kambing', 'food', 'per_pax', 'pax', null, 15, {
    tier_basis: 'pax',
    tiers: paxTiers(26, 24, 22, 15),
    aliases: ['briyani kambing', 'mutton biryani', 'beriani kambing'],
    companions: [
      { code: 'DP-SERVER', mode: 'per_pax', ratio: 50 },
      { code: 'DP-DELIVERY', mode: 'per_job', qty: 1 },
    ],
    inventory: [{ inventory_code: 'DP-KITCHEN', basis: 'pax', qty_per: 1 }],
  }),
  avItem('DP-AIR', 'Air sirap bandung / teh o ais', 'food', 'per_pax', 'pax', 1.5, 0.4, {
    aliases: ['air sirap', 'sirap bandung', 'air', 'drinks', 'teh o ais'],
  }),
  avItem('DP-DESSERT', 'Pencuci mulut (puding roti / buah potong)', 'food', 'per_pax', 'pax', 2, 0.8, {
    aliases: ['dessert', 'pencuci mulut', 'puding', 'buah'],
  }),
  avItem('DP-KUIH', 'Kuih-muih (3 jenis)', 'food', 'per_pax', 'pax', 2.5, 1, {
    aliases: ['kuih', 'kuih muih', 'kuih-muih'],
  }),
  avItem('DP-SERVER', 'Pelayan / server (5 jam)', 'service', 'per_unit', 'person', 120, 80, {
    aliases: ['server', 'pelayan', 'waiter', 'waitress'],
  }),
  avItem('DP-BUFFET', 'Set buffet line (chafing dish, meja, skirting)', 'rental', 'flat', 'set', 350, 120, {
    aliases: ['buffet line', 'chafing dish', 'meja buffet'],
  }),
  avItem('DP-KHEMAH', "Khemah 20'×20' + 10 meja + 80 kerusi", 'rental', 'flat', 'set', 850, 500, {
    aliases: ['khemah', 'canopy', 'tent', 'kanopi'],
    inventory: [{ inventory_code: 'KHEMAH-SET', basis: 'quantity', qty_per: 1 }],
  }),
  avItem('DP-PINGGAN', 'Pinggan kaca & cutlery', 'rental', 'per_pax', 'pax', 1.2, 0.3, {
    aliases: ['pinggan kaca', 'crockery', 'pinggan mangkuk'],
  }),
  avItem('DP-DELIVERY', 'Penghantaran (dalam 30 km dari Shah Alam)', 'delivery', 'flat', 'job', 150, 90, {
    aliases: ['delivery', 'hantar', 'penghantaran', 'transport'],
    inventory: [{ inventory_code: 'VAN', basis: 'fixed', qty_per: 1 }],
  }),
];

const demoDapurRules: { kind: string; name: string; params: Record<string, unknown> }[] = [
  {
    kind: 'tax',
    name: 'SST',
    params: {
      sst_registered: true,
      label: 'SST',
      rate_bps_by_category: { food: 600, service: 600, rental: 600, delivery: 600 },
      default_rate_bps: 600,
      confirm_note: 'Demo: F&B 6% applied to the whole catering bill. Whether off-premise catering is F&B is unverified; confirm with an accountant.',
    },
  },
  { kind: 'deposit', name: '30% deposit (of total)', params: { rate_bps: 3000, basis: 'total', round_to_sen: 1 } },
  { kind: 'surcharge', name: 'Weekend surcharge', params: { id: 'weekend', label: 'Weekend surcharge', categories: ['food'], bps: 500, when: { type: 'weekday', days: [0, 6] } } },
  { kind: 'minimum_charge', name: 'Minimum order', params: { subtotal_sen: rm(1000), label: 'Minimum order', category: 'food' } },
  { kind: 'margin_guardrail', name: 'Margin floor', params: { floor_bps: 3000 } },
];

const demoDapurInventory: SeedInventoryItem[] = [
  { code: 'DP-KITCHEN', name: 'Kitchen capacity', unit_label: 'pax/day', quantity_owned: 600, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'KAWAH', name: 'Kawah besar', unit_label: 'pcs', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'VAN', name: 'Van penghantaran', unit_label: 'vehicle', quantity_owned: 2, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
  { code: 'KHEMAH-SET', name: 'Set khemah 20×20', unit_label: 'set', quantity_owned: 3, subrent_cost_sen: null, subrent_label: null, tight_threshold_bps: 1000 },
];

const demoDapurBookings: SeedBooking[] = [
  {
    label: 'Majlis perkahwinan (Client P)',
    start_date: '2026-12-26',
    end_date: '2026-12-26',
    status: 'confirmed',
    allocations: [
      { inventory_code: 'DP-KITCHEN', quantity: 200 },
      { inventory_code: 'VAN', quantity: 1 },
    ],
  },
];

const demoDapurConfig = {
  vertical_label: 'catering (kenduri, corporate buffet)',
  labels: { job: 'Event', job_ms: 'Majlis', show_day: 'Event day', show_day_ms: 'Hari majlis', pax: 'pax', pax_ms: 'tetamu' },
  categories: [
    { key: 'food', label: 'Food', label_ms: 'Makanan', order: 1 },
    { key: 'service', label: 'Service', label_ms: 'Servis', order: 2, crew_list: true },
    { key: 'rental', label: 'Rental', label_ms: 'Sewaan', order: 3, gear_list: true },
    { key: 'delivery', label: 'Delivery', label_ms: 'Penghantaran', order: 4, gear_list: true },
  ],
  required_fields: ['show_dates', 'pax'],
  extraction_hints: [
    'kenduri = feast/wedding reception', 'khemah = canopy tent', 'tetamu = orang = pax', 'air = drinks',
    'kawah = large wok', 'lauk = dish', 'pinggan kaca = glass crockery',
  ],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'none',
  pdf: { show_explanations: true, language: 'ms', terms: [] },
  baseline: null,
};

export const demoDapurWorkspace: SeedWorkspace = {
  slug: 'demo-dapur',
  name: 'Demo Dapur',
  vertical: 'catering',
  is_demo: true,
  data_source: 'seed',
  brand: {
    primary_hex: '#1C1917',
    accent_hex: '#EA580C',
    address_line: 'Shah Alam, Selangor (demo)',
    footer_note: 'Demo company — illustrative prices',
  },
  config: demoDapurConfig,
  tone: {
    default_language: 'ms',
    sign_off: 'Terima kasih — Demo Dapur',
    mirror_client_language: true,
    sample_replies: [],
  },
  rate_card_name: 'Demo Dapur 2026',
  items: demoDapurItems,
  rules: demoDapurRules,
  inventory: demoDapurInventory,
  bookings: demoDapurBookings,
};

// ================================================================ TSL shell
export const tslWorkspace = {
  slug: 'team-sound-light',
  name: 'Team Sound & Light',
  vertical: 'av' as const,
  is_demo: false,
  data_source: 'real_user' as const, // set explicitly; column default is the safe team_test
  config: avConfigTemplate, // AV config template; real rate card loaded Day 1 via import-tsl
  brand: {} as Record<string, unknown>,
  tone: {} as Record<string, unknown>,
};
