/**
 * scripts/tsl-demo/data.ts — SYNTHETIC data for a sound-and-light company
 * modelled on interview notes (company profile only). Every price, quantity,
 * supplier, person and client here is invented for the demo. None of it is the
 * company's real data. RM values are converted to integer sen once, here.
 */

import type { SeedItem, SeedInventoryItem } from '../seed-data';

export const rm = (v: number): number => Math.round(v * 100);

type Cat = 'audio' | 'lighting' | 'video' | 'staging' | 'sfx' | 'crew' | 'welfare' | 'transport';
type Unit = SeedItem['unit_type'];
type Extra = Partial<SeedItem> & { stock?: string };

function item(code: string, name: string, category: Cat, unit_type: Unit, unit_label: string, rate: number, cost: number, aliases: string, extra: Extra = {}): SeedItem {
  const { stock, ...rest } = extra;
  return {
    code,
    name,
    category,
    unit_type,
    unit_label,
    rate_sen: rm(rate),
    cost_sen: rm(cost),
    tier_basis: null,
    tiers: [],
    aliases: aliases.split('|').filter(Boolean),
    is_package: false,
    presets: [],
    companions: [],
    rehearsal_applicable: category !== 'sfx' && category !== 'transport',
    ot_eligible: false,
    inventory: stock ? [{ inventory_code: stock, basis: 'quantity', qty_per: 1 }] : [],
    ...rest,
  };
}

const uses = (pairs: [string, number][]): SeedItem['inventory'] => pairs.map(([inventory_code, qty_per]) => ({ inventory_code, basis: 'fixed' as const, qty_per }));
const withs = (pairs: [string, number][]): SeedItem['companions'] => pairs.map(([code, qty]) => ({ code, mode: 'per_job' as const, qty }));
const tiers = (rows: [string, number, number | null, number, number][]): SeedItem['tiers'] =>
  rows.map(([label, min, max, rate, cost]) => ({ label, min, max, rate_sen: rm(rate), cost_sen: rm(cost) }));
const crew = { ot_eligible: true };

export const ITEMS: SeedItem[] = [
  // ------------------------------------------------------------ audio packages
  item('PKG-KARA', 'L-Acoustics Kara II line array package', 'audio', 'per_day', 'package', 0, 0,
    'kara|kara system|line array|big sound|concert sound|sound besar|full PA|main PA|dinner sound|sistem bunyi besar', {
      is_package: true,
      tier_basis: 'pax',
      tiers: tiers([['S', 1, 500, 4800, 900], ['M', 501, 1200, 7800, 1400], ['L', 1201, 2000, 11500, 2100], ['XL', 2001, null, 15500, 2900]]),
      inventory: uses([['KARA2', 12], ['SB28', 6], ['LA12X', 4]]),
      companions: withs([['CON-CL5', 1], ['CRW-FOH', 1], ['CRW-SYS', 1], ['CRW-HAND', 4], ['MEAL', 6], ['TRN-5T', 1]]),
    }),
  item('PKG-DVDOSC', 'L-Acoustics dV-DOSC package (outdoor)', 'audio', 'per_day', 'package', 8800, 1600,
    'dvdosc|dv dosc|outdoor line array|padang sound|sound luar', {
      is_package: true,
      inventory: uses([['DVDOSC', 12], ['SB28', 4], ['LA12X', 4]]),
      companions: withs([['CON-CL5', 1], ['CRW-FOH', 1], ['CRW-SYS', 1], ['CRW-HAND', 4], ['MEAL', 6], ['TRN-5T', 1]]),
    }),
  item('PKG-CONF', 'Conference sound package (4 point-source, compact desk)', 'audio', 'per_day', 'package', 1800, 320,
    'conference sound|simple sound|sound simple|small PA|PA kecil|seminar sound|sound untuk talk', {
      is_package: true,
      inventory: uses([['X12', 4], ['CON-SQ5', 1]]),
      companions: withs([['CRW-FOH', 1], ['MEAL', 1], ['TRN-VAN', 1]]),
    }),
  item('PKG-WED', 'Wedding / dinner sound package (tops, subs, 2 mics)', 'audio', 'per_day', 'package', 2400, 420,
    'wedding sound|sound kahwin|majlis sound|PA kahwin|reception sound', {
      is_package: true,
      inventory: uses([['X15', 4], ['KS28', 2], ['CON-SQ5', 1], ['ULXD-HH', 2]]),
      companions: withs([['CRW-FOH', 1], ['CRW-HAND', 2], ['MEAL', 3], ['TRN-3T', 1]]),
    }),
  // ------------------------------------------------------------ audio items
  item('SPK-KARA2', 'Kara II element (extra)', 'audio', 'per_day', 'pcs', 320, 45, 'extra kara|kara box|array element', { stock: 'KARA2' }),
  item('SUB-KS28', 'KS28 subwoofer (extra)', 'audio', 'per_day', 'pcs', 280, 40, 'extra sub|subwoofer|bass bin|sub tambah', { stock: 'KS28' }),
  item('SPK-DELAY', 'Delay / fill speaker X12', 'audio', 'per_day', 'pcs', 180, 25, 'delay speaker|fill speaker|front fill|speaker belakang', { stock: 'X12' }),
  item('MON-X15', 'X15 HiQ stage monitor', 'audio', 'per_day', 'pcs', 160, 20, 'monitor|wedge|foldback|monitor speaker', { stock: 'X15' }),
  item('IEM', 'Wireless in-ear monitor set', 'audio', 'per_day', 'set', 220, 30, 'iem|in ear|in-ear monitor|earpiece penyanyi', { stock: 'IEM', companions: withs([['RF-COORD', 1]]) }),
  item('MIC-HH', 'Wireless handheld mic (Shure ULX-D)', 'audio', 'per_day', 'pcs', 160, 18, 'wireless mic|handheld|wireless handheld|mic tangan|mic wireless|cordless mic', { stock: 'ULXD-HH', companions: withs([['RF-COORD', 1]]) }),
  item('MIC-LAP', 'Wireless lapel mic', 'audio', 'per_day', 'pcs', 160, 18, 'lapel|clip on mic|clip-on|mic kolar|lavalier', { stock: 'ULXD-LAP', companions: withs([['RF-COORD', 1]]) }),
  item('MIC-HS', 'Wireless headset mic (DPA)', 'audio', 'per_day', 'pcs', 220, 28, 'headset mic|headmic|mic kepala|madonna mic', { stock: 'ULXD-HS', companions: withs([['RF-COORD', 1]]) }),
  item('MIC-WIRED', 'Wired vocal / instrument mic', 'audio', 'per_day', 'pcs', 30, 3, 'wired mic|sm58|mic biasa|instrument mic', { stock: 'SM58' }),
  item('MIC-GOOSE', 'Podium gooseneck mic pair', 'audio', 'per_day', 'pair', 120, 15, 'podium mic|gooseneck|mic rostrum|mic pentas ucapan', { stock: 'GOOSE' }),
  item('BAND-KIT', 'Live band backline mic and DI kit', 'audio', 'per_day', 'set', 900, 120, 'band setup|live band|backline|band kit|setup band', { stock: 'BANDKIT' }),
  item('CON-CL5', 'Yamaha CL5 digital console (FOH)', 'audio', 'per_day', 'pcs', 1600, 180, 'console|mixer|mixing desk|FOH desk|cl5', { stock: 'CL5' }),
  item('CON-SQ5', 'Allen & Heath SQ-5 compact console', 'audio', 'per_day', 'pcs', 600, 70, 'small mixer|compact console|sq5|mixer kecil', { stock: 'CON-SQ5' }),
  item('RF-COORD', 'Wireless frequency coordination', 'audio', 'flat', 'job', 350, 0, 'frequency coordination|rf'),
  item('INTERCOM', 'Wireless intercom (4 beltpacks)', 'audio', 'per_day', 'set', 450, 60, 'intercom|clear com|walkie crew', { stock: 'INTERCOM' }),
  // ------------------------------------------------------------ lighting
  item('PKG-LX-DIN', 'Dinner lighting package (12 wash, 4 moving, desk)', 'lighting', 'per_day', 'package', 3200, 520,
    'dinner lighting|lighting package|lampu dinner|basic lighting|lighting simple', {
      is_package: true,
      inventory: uses([['PAR', 12], ['MH-SPOT', 4], ['MA3', 1]]),
      companions: withs([['CRW-LXOP', 1], ['CRW-HAND', 2], ['MEAL', 3]]),
    }),
  item('LX-BEAM', 'Moving head beam', 'lighting', 'per_day', 'pcs', 260, 35, 'beam|sharpy|beam light|moving beam', { stock: 'MH-BEAM' }),
  item('LX-SPOT', 'Moving head spot', 'lighting', 'per_day', 'pcs', 320, 45, 'moving head|moving light|spot moving|lampu bergerak|moving lights', { stock: 'MH-SPOT', companions: withs([['CON-MA3', 1], ['CRW-LXOP', 1]]) }),
  item('LX-WASH', 'Moving head wash', 'lighting', 'per_day', 'pcs', 280, 38, 'moving wash|wash moving', { stock: 'MH-WASH' }),
  item('LX-PAR', 'LED par / uplight', 'lighting', 'per_day', 'pcs', 55, 6, 'par light|uplight|par can|lampu warna|uplighting', {
    stock: 'PAR',
  }),
  item('LX-FS', 'Follow-spot', 'lighting', 'per_day', 'pcs', 480, 60, 'follow spot|followspot|spotlight ikut|spot ikut orang', { stock: 'FSPOT', companions: [{ code: 'CRW-FS', mode: 'per_unit', qty: 1 }] }),
  item('LX-BLIND', 'Audience blinder', 'lighting', 'per_day', 'pcs', 90, 10, 'blinder|molefay|lampu silau', { stock: 'BLINDER' }),
  item('LX-PROFILE', 'Profile / leko key light', 'lighting', 'per_day', 'pcs', 110, 12, 'profile light|leko|key light|front light|lampu depan', { stock: 'PROFILE' }),
  item('LX-HAZE', 'Hazer with fan', 'lighting', 'per_day', 'pcs', 220, 40, 'hazer|haze|asap nipis', { stock: 'HAZER' }),
  item('CON-MA3', 'grandMA3 lighting console', 'lighting', 'per_day', 'pcs', 1400, 160, 'lighting console|lighting desk|grandma|ma3', { stock: 'MA3' }),
  // ------------------------------------------------------------ video / LED
  item('LED-P29', 'LED wall P2.9 indoor', 'video', 'per_day', 'sqm', 230, 70, 'fine pitch|p2.9|sharp led|led corporate', {
    stock: 'LED-P29',
    presets: [{ id: 'main', label: '6m x 3m main', size: { width_m: 6, height_m: 3 } }, { id: 'wide', label: '6m x 2.5m banner', size: { width_m: 6, height_m: 2.5 } }],
    companions: withs([['VID-PROC', 1], ['CRW-LED', 2]]),
  }),
  item('LED-P39', 'LED wall P3.9', 'video', 'per_day', 'sqm', 170, 50, 'led wall|led screen|led backdrop|skrin led|screen besar|big led|backdrop led', {
    stock: 'LED-P39',
    presets: [
      { id: 'std', label: '6m x 3.5m backdrop', size: { width_m: 6, height_m: 3.5 } },
      { id: 'wide', label: '9m x 3.5m widescreen', size: { width_m: 9, height_m: 3.5 } },
      { id: 'side', label: '3m x 2m side screen', size: { width_m: 3, height_m: 2 } },
    ],
    companions: withs([['VID-PROC', 1], ['CRW-LED', 2]]),
  }),
  item('LED-OUT', 'LED wall P4.8 outdoor', 'video', 'per_day', 'sqm', 190, 60, 'outdoor led|p4.8|led luar|padang screen', {
    stock: 'LED-P48',
    presets: [{ id: 'std', label: '6m x 4m outdoor', size: { width_m: 6, height_m: 4 } }, { id: 'side', label: '3m x 2m side', size: { width_m: 3, height_m: 2 } }],
    companions: withs([['VID-PROC', 1], ['CRW-LED', 2]]),
  }),
  item('VID-PROC', 'LED processor and video switcher', 'video', 'per_day', 'set', 900, 120, 'video switcher|processor|switcher', { stock: 'VPROC' }),
  item('VID-PROJ', '10K lumen projector with 200 inch screen', 'video', 'per_day', 'set', 1100, 160, 'projector|screen projector|lcd projector|projektor', { stock: 'PROJ' }),
  item('VID-CAM', 'Live feed camera with operator kit', 'video', 'per_day', 'set', 950, 150, 'camera|live feed|kamera|IMAG', { stock: 'CAM' }),
  item('VID-TV', '55 inch confidence / display TV', 'video', 'per_day', 'pcs', 180, 25, 'tv|confidence monitor|plasma|skrin kecil', { stock: 'TV55' }),
  item('VID-PLAY', 'Playback laptop and clicker kit', 'video', 'per_day', 'set', 250, 30, 'playback|laptop|clicker|slides', { stock: 'PLAYBACK' }),
  // ------------------------------------------------------------ staging / structure
  item('STG-DECK', 'Stage deck 4ft x 8ft', 'staging', 'per_day', 'pcs', 65, 8, 'stage deck|platform|pentas|stage panel', {
    stock: 'DECK',
  }),
  item('STG-TRUSS', 'Aluminium truss (per metre)', 'staging', 'per_day', 'm', 35, 4, 'truss|trussing|goalpost|rangka', { stock: 'TRUSS' }),
  item('STG-ROOF', 'Roofed outdoor stage structure', 'staging', 'flat', 'job', 6500, 2600, 'roof stage|canopy stage|stage berbumbung|outdoor roof', { inventory: uses([['ROOF', 1]]) }),
  item('STG-MOTOR', 'Chain motor 1T with rigging', 'staging', 'per_day', 'pcs', 220, 30, 'chain motor|hoist|motor', { stock: 'MOTOR' }),
  item('STG-ROSTRUM', 'Acrylic rostrum', 'staging', 'per_day', 'pcs', 180, 15, 'rostrum|podium|lectern', { stock: 'ROSTRUM' }),
  item('STG-BACKDROP', 'Black drape backdrop (per metre)', 'staging', 'per_day', 'm', 28, 5, 'backdrop kain|drape|black cloth|pipe and drape', { stock: 'DRAPE' }),
  item('PWR-GEN', '100 kVA silent generator with diesel', 'staging', 'per_day', 'unit', 2400, 1500, 'genset|generator|power supply|jana kuasa'),
  item('PWR-DB', 'Power distribution and cabling', 'staging', 'flat', 'job', 450, 80, 'power distro|db box|wiring'),
  // ------------------------------------------------------------ special effects
  item('SFX-CO2', 'CO2 jet', 'sfx', 'per_day', 'pcs', 320, 90, 'co2|co2 jet|smoke jet', { stock: 'CO2' }),
  item('SFX-SPARK', 'Cold spark machine', 'sfx', 'per_day', 'pcs', 280, 70, 'cold spark|sparkular|firework indoor|bunga api', { stock: 'SPARK' }),
  item('SFX-CONF', 'Confetti blaster (one shot)', 'sfx', 'per_unit', 'shot', 380, 150, 'confetti|kertas warna|confetti cannon'),
  item('SFX-FOG', 'Low fog / dry ice effect', 'sfx', 'per_unit', 'effect', 750, 300, 'dry ice|low fog|awan lantai'),
  item('SFX-REVEAL', 'Kabuki drop for product reveal', 'sfx', 'flat', 'job', 1400, 350, 'kabuki|curtain drop|reveal|unveiling'),
  // ------------------------------------------------------------ crew
  item('CRW-PM', 'Project manager / show caller', 'crew', 'per_day', 'person', 850, 420, 'project manager|show caller|pm', crew),
  item('CRW-FOH', 'FOH sound engineer', 'crew', 'per_day', 'person', 750, 380, 'sound engineer|sound man|audio engineer|orang sound', crew),
  item('CRW-SYS', 'System / monitor technician', 'crew', 'per_day', 'person', 550, 280, 'system tech|monitor engineer|audio tech', crew),
  item('CRW-LXOP', 'Lighting designer / operator', 'crew', 'per_day', 'person', 700, 340, 'lighting operator|lighting man|orang lampu|ld', crew),
  item('CRW-LED', 'LED / video technician', 'crew', 'per_day', 'person', 550, 270, 'led technician|video tech|vj|orang led', crew),
  item('CRW-RIG', 'Certified rigger', 'crew', 'per_day', 'person', 500, 260, 'rigger|rigging crew', crew),
  item('CRW-HAND', 'Stagehand / loader', 'crew', 'per_day', 'person', 220, 120, 'stagehand|loader|crew biasa|helper|budak angkat', crew),
  item('CRW-FS', 'Follow-spot operator', 'crew', 'per_day', 'person', 250, 130, 'followspot operator', crew),
  item('CRW-OT', 'Crew overtime (per crew hour)', 'crew', 'per_hour', 'hour', 40, 30, 'overtime|ot|lebih masa'),
  item('MEAL', 'Crew meals (per person per day)', 'welfare', 'per_day', 'person', 50, 47, 'crew meal|makan crew|meals'),
  item('PERDIEM', 'Outstation per diem (per person per day)', 'welfare', 'per_day', 'person', 80, 70, 'per diem|elaun outstation'),
  item('HOTEL', 'Crew accommodation (per room per night)', 'welfare', 'per_day', 'room', 190, 160, 'hotel|bilik|penginapan'),
  // ------------------------------------------------------------ transport
  item('TRN-VAN', 'Van delivery and collection (Klang Valley)', 'transport', 'flat', 'job', 350, 180, 'van|delivery van'),
  item('TRN-3T', '3-ton lorry (Klang Valley, return)', 'transport', 'flat', 'job', 750, 420, '3 ton|lorry|lori|3-ton|lori tiga tan', { inventory: uses([['LORRY3', 1]]) }),
  item('TRN-5T', '5-ton lorry (Klang Valley, return)', 'transport', 'flat', 'job', 1200, 650, '5 ton|5-ton|big lorry|lori besar', { inventory: uses([['LORRY5', 1]]) }),
  item('TRN-KM', 'Outstation petrol and toll (per km)', 'transport', 'per_unit', 'km', 3.2, 2.4, 'outstation|petrol|toll|mileage'),
  item('TRN-STANDBY', 'Lorry standby (per day)', 'transport', 'per_day', 'vehicle', 450, 250, 'lorry standby|lori standby'),
];

/** Who covers a shortfall first: the in-house partner company, then category suppliers. */
export const LIGHTWAVE = 'LightWave (in-house partner)';

const stock = (code: string, name: string, owned: number, subrent: number | null, supplier: string | null, unit = 'pcs'): SeedInventoryItem => ({
  code,
  name,
  unit_label: unit,
  quantity_owned: owned,
  subrent_cost_sen: subrent === null ? null : rm(subrent),
  subrent_label: supplier,
  tight_threshold_bps: 1500,
});

export const INVENTORY: SeedInventoryItem[] = [
  stock('KARA2', 'L-Acoustics Kara II element', 24, 150, LIGHTWAVE),
  stock('DVDOSC', 'L-Acoustics dV-DOSC element', 16, 130, 'Gemilang Audio Hire'),
  stock('SB28', 'SB28 subwoofer', 12, 140, LIGHTWAVE),
  stock('KS28', 'KS28 subwoofer', 6, 170, LIGHTWAVE),
  stock('LA12X', 'LA12X amplified controller', 10, 220, LIGHTWAVE),
  stock('X15', 'X15 HiQ monitor', 16, 80, LIGHTWAVE),
  stock('X12', 'X12 point source', 14, 85, 'Gemilang Audio Hire'),
  stock('IEM', 'In-ear monitor set', 6, 110, 'Frekuensi Wireless'),
  stock('ULXD-HH', 'Wireless handheld mic', 20, 70, 'Frekuensi Wireless'),
  stock('ULXD-LAP', 'Wireless lapel mic', 10, 70, 'Frekuensi Wireless'),
  stock('ULXD-HS', 'Wireless headset mic', 6, 95, 'Frekuensi Wireless'),
  stock('SM58', 'Wired mic', 48, 10, LIGHTWAVE),
  stock('GOOSE', 'Gooseneck pair', 4, 50, 'Gemilang Audio Hire', 'pair'),
  stock('BANDKIT', 'Backline mic and DI kit', 2, 400, 'Gemilang Audio Hire', 'set'),
  stock('CL5', 'Yamaha CL5', 3, 700, LIGHTWAVE),
  stock('CON-SQ5', 'SQ-5 console', 4, 250, LIGHTWAVE),
  stock('INTERCOM', 'Intercom set', 3, 180, LIGHTWAVE, 'set'),
  stock('MH-BEAM', 'Moving head beam', 16, 120, LIGHTWAVE),
  stock('MH-SPOT', 'Moving head spot', 16, 160, LIGHTWAVE),
  stock('MH-WASH', 'Moving head wash', 12, 140, LIGHTWAVE),
  stock('PAR', 'LED par', 64, 18, LIGHTWAVE),
  stock('FSPOT', 'Follow-spot', 4, 220, 'Sinar Pentas Lighting'),
  stock('BLINDER', 'Blinder', 12, 35, 'Sinar Pentas Lighting'),
  stock('PROFILE', 'Profile light', 16, 45, LIGHTWAVE),
  stock('HAZER', 'Hazer', 4, 100, LIGHTWAVE),
  stock('MA3', 'grandMA3 console', 2, 650, LIGHTWAVE),
  stock('LED-P29', 'LED P2.9 cabinets', 18, 120, 'Piksel Visual Rental', 'sqm'),
  stock('LED-P39', 'LED P3.9 cabinets', 48, 85, LIGHTWAVE, 'sqm'),
  stock('LED-P48', 'LED P4.8 outdoor cabinets', 36, 95, 'Piksel Visual Rental', 'sqm'),
  stock('VPROC', 'LED processor / switcher', 3, 420, LIGHTWAVE, 'set'),
  stock('PROJ', 'Projector and screen', 3, 480, 'Piksel Visual Rental', 'set'),
  stock('CAM', 'Camera kit', 2, 450, 'Piksel Visual Rental', 'set'),
  stock('TV55', '55 inch TV', 8, 90, 'Piksel Visual Rental'),
  stock('PLAYBACK', 'Playback kit', 4, 110, LIGHTWAVE, 'set'),
  stock('DECK', 'Stage deck 4x8', 40, 30, 'Rangka Jaya Structures'),
  stock('TRUSS', 'Truss metres', 90, 15, 'Rangka Jaya Structures', 'm'),
  stock('ROOF', 'Outdoor roof structure', 1, 4200, 'Rangka Jaya Structures', 'set'),
  stock('MOTOR', 'Chain motor', 8, 120, 'Rangka Jaya Structures'),
  stock('ROSTRUM', 'Rostrum', 3, 70, 'Rangka Jaya Structures'),
  stock('DRAPE', 'Drape metres', 80, 12, 'Rangka Jaya Structures', 'm'),
  stock('CO2', 'CO2 jet', 6, 180, 'Efek Ajaib SFX'),
  stock('SPARK', 'Cold spark machine', 8, 150, 'Efek Ajaib SFX'),
  stock('LORRY3', '3-ton lorry', 2, 520, 'Maju Logistik', 'vehicle'),
  stock('LORRY5', '5-ton lorry', 2, 850, 'Maju Logistik', 'vehicle'),
];

export const RULES = [
  {
    kind: 'tax',
    name: 'SST (illustrative — confirm with accountant)',
    params: {
      sst_registered: true,
      label: 'SST',
      rate_bps_by_category: { audio: 600, lighting: 600, video: 600, staging: 600, sfx: 800, crew: 800, welfare: 800, transport: 800 },
      default_rate_bps: 800,
      confirm_note: 'Illustrative demo rates. Confirm registration and rates with the accountant.',
    },
  },
  { kind: 'deposit', name: '50% deposit locks the date', params: { rate_bps: 5000, basis: 'total', round_to_sen: 100 } },
  {
    kind: 'multi_day_discount',
    name: 'Multi-day gear discount',
    params: { categories: ['audio', 'lighting', 'video', 'staging'], tiers: [{ min_days: 2, bps: 1000 }, { min_days: 3, bps: 2000 }] },
  },
  {
    kind: 'rehearsal_day',
    name: 'Setup / rehearsal day: 40% gear, full crew and meals',
    params: { by_category: { audio: 4000, lighting: 4000, video: 4000, staging: 4000, crew: 10000, welfare: 10000 }, placement: 'before_show' },
  },
  { kind: 'minimum_charge', name: 'Minimum job', params: { subtotal_sen: rm(1500), label: 'Minimum charge', category: 'audio' } },
  {
    kind: 'surcharge',
    name: 'Outstation',
    params: { id: 'outstation', label: 'Outstation handling', categories: ['crew'], bps: 1500, when: { type: 'flag', flag: 'outstation' } },
  },
  { kind: 'margin_guardrail', name: 'Margin floor', params: { floor_bps: 3500 } },
  { kind: 'overtime', name: 'Crew overtime', params: { crew_day_hours: 12, ot_item_code: 'CRW-OT', ot_cost_per_hour_sen: rm(30) } },
];

export const SUPPLIERS: [string, string][] = [
  [LIGHTWAVE, 'audio'], [LIGHTWAVE, 'lighting'], [LIGHTWAVE, 'video'],
  ['Gemilang Audio Hire', 'audio'], ['Frekuensi Wireless', 'audio'], ['Bayu Bunyi Services', 'audio'], ['Decibel Utara', 'audio'], ['Nada Pro Rental', 'audio'], ['KL Backline Co', 'audio'], ['Gelombang AV', 'audio'], ['Suara Emas Sound', 'audio'],
  ['Sinar Pentas Lighting', 'lighting'], ['Cahaya Kota', 'lighting'], ['Lumen Selatan', 'lighting'], ['Terang Bulan Lights', 'lighting'], ['Prisma Stage Lighting', 'lighting'], ['Kilat Rental', 'lighting'],
  ['Piksel Visual Rental', 'video'], ['Skrin Gergasi', 'video'], ['Visi Wall Asia', 'video'], ['Projek Imej', 'video'], ['Digital Layar', 'video'],
  ['Rangka Jaya Structures', 'structure'], ['Pentas Kukuh', 'structure'], ['Besi Tinggi Truss', 'structure'], ['Khemah Mega', 'structure'], ['Tapak Teguh Staging', 'structure'], ['Kuasa Genset Hire', 'structure'],
  ['Efek Ajaib SFX', 'effects'], ['Percikan Effects', 'effects'], ['Asap Warna Studio', 'effects'], ['Gegar FX', 'effects'],
  ['Maju Logistik', 'transport'], ['Roda Pantas Lorry', 'transport'], ['Hantar Cepat Haulage', 'transport'],
];

/** Invented contact people and notes (no phone numbers: these are not real businesses). */
export const SUPPLIER_NOTES: Record<string, { contact: string; note: string }> = {
  [LIGHTWAVE]: { contact: 'ask for Daus (ops)', note: 'Same warehouse — check here first, can deliver same day.' },
  'Gemilang Audio Hire': { contact: 'ask for Mr Lim', note: 'Carries dV-DOSC and point source. Needs 2 days notice.' },
  'Frekuensi Wireless': { contact: 'ask for Aina', note: 'Wireless mics and IEM. Licensed frequencies.' },
  'Sinar Pentas Lighting': { contact: 'ask for Raj', note: 'Follow-spots and blinders. Weekend crew available.' },
  'Piksel Visual Rental': { contact: 'ask for Kelvin', note: 'LED P2.9 and outdoor P4.8. Quote per sqm per day.' },
  'Rangka Jaya Structures': { contact: 'ask for Azlan', note: 'Truss, roof and decks. Rigging certificate on request.' },
  'Efek Ajaib SFX': { contact: 'ask for Siva', note: 'CO2, cold spark, confetti. Venue approval letter needed.' },
  'Maju Logistik': { contact: 'ask for Pak Din', note: '3-ton and 5-ton lorries, book 24 hours ahead.' },
};

/** [name, specialty, seniority] — invented people. */
export const STAFF: [string, string, string][] = [
  ['Manager A', 'operations', 'manager'], ['Manager B', 'audio', 'manager'], ['Manager C', 'lighting', 'manager'], ['Manager D', 'accounts and bookings', 'manager'],
  ['Aiman', 'audio', 'senior'], ['Kavin', 'audio', 'senior'], ['Wei Jie', 'audio', 'mid'], ['Faizal', 'lighting', 'senior'], ['Priya', 'lighting', 'mid'],
  ['Hafiz', 'video', 'senior'], ['Jun Hao', 'video', 'junior'], ['Suresh', 'rigging', 'senior'], ['Amir', 'stage', 'mid'], ['Danish', 'stage', 'junior'], ['Mei Ling', 'stage', 'junior'],
];

export const VENUES: { label: string; city: string; outstation: boolean }[] = [
  { label: 'MITEC', city: 'Kuala Lumpur', outstation: false },
  { label: 'KLCC Convention Centre', city: 'Kuala Lumpur', outstation: false },
  { label: 'Sunway Pyramid Convention', city: 'Petaling Jaya', outstation: false },
  { label: 'One World Hotel', city: 'Petaling Jaya', outstation: false },
  { label: 'Setia City Convention Centre', city: 'Shah Alam', outstation: false },
  { label: 'Putrajaya Marriott', city: 'Putrajaya', outstation: false },
  { label: 'PICC', city: 'Putrajaya', outstation: false },
  { label: 'WTC KL', city: 'Kuala Lumpur', outstation: false },
  { label: 'Axiata Arena concourse', city: 'Kuala Lumpur', outstation: false },
  { label: 'Dataran Shah Alam', city: 'Shah Alam', outstation: false },
  { label: 'SPICE Arena', city: 'Penang', outstation: true },
  { label: 'Persada Johor', city: 'Johor Bahru', outstation: true },
  { label: 'Ipoh Convention Centre', city: 'Ipoh', outstation: true },
  { label: 'MIECC', city: 'Seri Kembangan', outstation: false },
];

/** How speech recognition tends to hear these names. */
const VENUE_ALIASES: Record<string, string[]> = {
  MITEC: ['mytech', 'mitech', 'my tech', 'mi tech', 'm i tech', 'mytec', 'matrade'],
  'KLCC Convention Centre': ['klcc', 'kl convention', 'convention centre kl'],
  'Sunway Pyramid Convention': ['sunway pyramid', 'sunway convention', 'sunway'],
  'One World Hotel': ['one world', '1 world', 'one utama world'],
  'Setia City Convention Centre': ['setia city', 'scc'],
  'Putrajaya Marriott': ['marriott putrajaya', 'putrajaya marriot', 'marriot'],
  PICC: ['pic', 'p i c c', 'putrajaya convention', 'putrajaya international'],
  'WTC KL': ['world trade centre', 'world trade center', 'wtc', 'pwtc'],
  'Axiata Arena concourse': ['axiata', 'axiata arena', 'bukit jalil'],
  'Dataran Shah Alam': ['dataran', 'padang shah alam'],
  'SPICE Arena': ['spice', 'spice penang', 'spice arena penang'],
  'Persada Johor': ['persada', 'persada jb'],
  'Ipoh Convention Centre': ['ipoh convention', 'icc ipoh'],
  MIECC: ['mines', 'mines exhibition', 'miecc serdang'],
};

export const CONFIG = {
  vertical_label: 'event production: sound, lighting, LED, structures and staging',
  labels: { job: 'Show', job_ms: 'Show', show_day: 'Show day', show_day_ms: 'Hari show', pax: 'pax', pax_ms: 'pax' },
  categories: [
    { key: 'audio', label: 'Audio', label_ms: 'Audio', order: 1, gear_list: true },
    { key: 'lighting', label: 'Lighting', label_ms: 'Lampu', order: 2, gear_list: true },
    { key: 'video', label: 'LED and video', label_ms: 'LED dan video', order: 3, gear_list: true },
    { key: 'staging', label: 'Stage and structure', label_ms: 'Pentas dan struktur', order: 4, gear_list: true },
    { key: 'sfx', label: 'Special effects', label_ms: 'Kesan khas', order: 5, gear_list: true },
    { key: 'crew', label: 'Crew', label_ms: 'Kru', order: 6, crew_list: true },
    { key: 'welfare', label: 'Meals and lodging', label_ms: 'Makan dan penginapan', order: 7 },
    { key: 'transport', label: 'Transport', label_ms: 'Pengangkutan', order: 8, gear_list: true },
  ],
  required_fields: ['show_dates'],
  extraction_hints: [
    'bro/boss/dia nak = the client wants', 'orang / tetamu / heads = pax', 'sound besar / concert sound = PKG-KARA line array package',
    'sound simple / PA kecil for talk = PKG-CONF', 'kahwin / wedding reception = PKG-WED', 'outdoor / padang = dV-DOSC and outdoor LED',
    'mic tangan = wireless handheld; mic kolar / clip = lapel', 'moving head / moving light = LX-SPOT unless beam is said',
    'skrin / LED backdrop = LED-P39 unless outdoor or P2.9 is said', 'pentas = stage deck; rangka = truss',
    'setup day / raptai / rehearsal = rehearsal days', 'lusa = day after tomorrow; minggu depan = next week; hujung bulan = end of month',
    'Penang, Johor, Ipoh venues = outstation flag true', 'car launch reveal = kabuki drop',
    'Mytech / Mitech / my tech = MITEC (the KL exhibition centre)', 'diskaun / potong harga = discount',
  ],
  thresholds: { min_line_confidence: 0.6, min_field_confidence: 0.7, alias_prematch_min: 0.5, max_questions_per_run: 3 },
  rehearsal_placement: 'before_show',
  pdf: {
    show_explanations: false,
    language: 'en',
    terms: [
      'DEMO QUOTATION: all prices are illustrative.',
      'Payment: 50% on acceptance, 30% after setup before the event, 20% within 7 days after the event.',
      'Your date is locked only once the 50% deposit is received.',
      'Postponements are accommodated subject to availability.',
      'Damage caused by negligence is chargeable.',
      'Prices valid 14 days.',
    ],
  },
  baseline: null,
  payment_schedule: [
    { label: 'Deposit (locks date)', bps: 5000, client_label: 'deposit to confirm your date' },
    { label: 'After setup', bps: 3000, client_label: 'after setup, before the event starts' },
    { label: 'After event (5-7 days)', bps: 2000, client_label: 'within 7 days after the event' },
  ],
  lock_date_on: 'deposit',
  venues: VENUES.map((v) => ({ ...v, aliases: VENUE_ALIASES[v.label] ?? [] })),
  suppliers: SUPPLIERS.map(([name, category]) => ({ name, category, ...(SUPPLIER_NOTES[name] ?? {}) })),
};

export const TONE = {
  default_language: 'mixed',
  sign_off: 'Warm regards,\nTeam Sound & Light',
  mirror_client_language: true,
  sample_replies: [
    'Hi boss, thanks for the enquiry. Here is our costing, shout if you want to tweak anything.',
    'Salam, ni quotation untuk event tu. Date kita lock bila deposit masuk ya.',
  ],
};
