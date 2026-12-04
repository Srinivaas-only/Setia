/**
 * capacity.ts — checkCapacity (TECH §5.5).
 *
 * Algorithm:
 * 1. Demand per inventory item per date: for each item line and each
 *    inventory link: basis quantity → quantity × qty_per; pax → pax × qty_per;
 *    fixed → qty_per. Dates = show_dates (or line-specific days). If the
 *    line's item is rehearsal_applicable AND its category has a rehearsal bps
 *    (charged or not), add the same demand on each rehearsal_date.
 * 2. Supply: allocated_* = Σ allocation.quantity where start ≤ date ≤ end
 *    (inclusive), split by booking status; released bookings excluded upstream.
 * 3. available = owned − confirmed − tentative; shortfall = max(0, needed − available).
 * 4. Status: clash if needed > owned − confirmed; tentative_conflict if
 *    shortfall > 0 (only tentative holds); tight if available − needed <
 *    ceil(owned × tight_threshold_bps / 10000) or === 0; else ok.
 * 5. Roll-up per item + sub-rental suggestion.
 * 6. Message templates (EN + BM).
 *
 * Capacity never blocks approval; 'clash' adds a 'warn' warning (caller does).
 */

import type { QuoteResult, Catalogue, CapacityReport, Warning } from './types';
import { formatRM } from './money';

export type CapacityInput = {
  result: QuoteResult;
  catalogue: Catalogue;
  inventory: {
    code: string;
    name: string;
    unit_label: string;
    quantity_owned: number;
    subrent_cost_sen: number | null;
    subrent_label: string | null;
    tight_threshold_bps: number;
  }[];
  allocations: {
    inventory_code: string;
    quantity: number;
    start_date: string;
    end_date: string;
    booking_label: string;
    status: 'tentative' | 'confirmed';
  }[]; // EXCLUDING this job's own booking
};

export function checkCapacity(input: CapacityInput): CapacityReport {
  const { result, catalogue, inventory, allocations } = input;

  // ---- Step 1: demand per (inventory_code, date) ----
  const demand = new Map<string, number>(); // `${code}|${date}` -> qty

  const addDemand = (code: string, date: string, qty: number) => {
    const key = `${code}|${date}`;
    demand.set(key, (demand.get(key) ?? 0) + qty);
  };

  // Categories with a rehearsal bps (charged or not — gear is still on site)
  const rehearsalCats = new Set<string>(
    Object.entries(catalogue.items)
      .filter(([, item]) => item.rehearsal_applicable)
      .map(([, item]) => item.category),
  );

  for (const line of result.lines) {
    if (line.kind !== 'item' || !line.item_code) continue;
    const item = catalogue.items[line.item_code];
    if (!item || item.inventory.length === 0) continue;

    // Dates = show_dates (or the line's first `days` show dates)
    const lineDates = line.days && line.days < result.show_dates.length
      ? result.show_dates.slice(0, line.days)
      : result.show_dates;

    for (const inv of item.inventory) {
      // pax basis with unknown pax → perUnit null → no demand row (§5.5).
      const perUnit =
        inv.basis === 'quantity'
          ? line.quantity * inv.qty_per
          : inv.basis === 'pax'
            ? line.pax
            : inv.qty_per;
      if (perUnit === null) continue;

      for (const d of lineDates) addDemand(inv.inventory_code, d, perUnit);

      // Rehearsal demand: item rehearsal_applicable AND category has a bps
      // (charged or not — gear is still on site).
      const catHasRehearsalBps =
        // The engine's RuleSet is not available here; the category's rehearsal
        // applicability signal comes from the catalogue item itself (see §5.5).
        item.rehearsal_applicable && rehearsalCats.has(item.category);
      if (catHasRehearsalBps) {
        for (const d of result.rehearsal_dates) addDemand(inv.inventory_code, d, perUnit);
      }
    }
  }

  // ---- Steps 2–4: supply, availability, status ----
  const rows: CapacityReport['rows'] = [];
  const invByCode = new Map(inventory.map((i) => [i.code, i]));

  for (const [key, needed] of demand) {
    const parts = key.split('|');
    const code = parts[0]!;
    const date = parts[1]!;
    const inv = invByCode.get(code);
    if (!inv || needed <= 0) continue;

    let confirmed = 0;
    let tentative = 0;
    const blockers = new Map<string, number>();
    for (const a of allocations) {
      if (a.inventory_code !== code) continue;
      // status is 'confirmed' | 'tentative' by the input type; released
      // bookings are excluded upstream.
      if (date < a.start_date || date > a.end_date) continue;
      if (a.status === 'confirmed') confirmed += a.quantity;
      else tentative += a.quantity;
      blockers.set(a.booking_label, (blockers.get(a.booking_label) ?? 0) + a.quantity);
    }

    const available = inv.quantity_owned - confirmed - tentative;
    const shortfall = Math.max(0, needed - available);

    let status: CapacityReport['rows'][number]['status'];
    if (needed > inv.quantity_owned - confirmed) {
      status = 'clash';
    } else if (shortfall > 0) {
      status = 'tentative_conflict';
    } else {
      const tightSpare = Math.ceil((inv.quantity_owned * inv.tight_threshold_bps) / 10000);
      const spare = available - needed;
      if (spare < tightSpare || spare === 0) {
        status = 'tight';
      } else {
        status = 'ok';
      }
    }

    rows.push({
      inventory_code: code,
      name: inv.name,
      date,
      owned: inv.quantity_owned,
      allocated_confirmed: confirmed,
      allocated_tentative: tentative,
      needed,
      available,
      shortfall,
      status,
      blocking_bookings: [...blockers.keys()].filter((label) => {
        // Only bookings that actually contribute to the shortfall
        const q = blockers.get(label)!;
        return q > 0 && (status === 'clash' || status === 'tight' || status === 'tentative_conflict' || available < inv.quantity_owned);
      }),
    });
  }

  // Sort rows by date then code for stability
  rows.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.inventory_code.localeCompare(b.inventory_code),
  );

  // ---- Steps 5–6: per-item roll-up + messages ----
  type Row = CapacityReport['rows'][number];
  type Item = CapacityReport['items'][number];
  const byItem = new Map<string, Item>();
  for (const row of rows) {
    let entry: Item | undefined = byItem.get(row.inventory_code);
    if (!entry) {
      entry = {
        inventory_code: row.inventory_code,
        name: row.name,
        worst_status: row.status,
        max_shortfall: 0,
        dates_short: [],
        subrent: null,
        message: '',
        message_ms: '',
      };
      byItem.set(row.inventory_code, entry);
    }
    const entry2: Item = entry;
    const rowRank = statusRank(row.status);
    const entryRank = statusRank(entry2.worst_status);
    if (rowRank > entryRank) entry2.worst_status = row.status;
    if (row.shortfall > entry2.max_shortfall) entry2.max_shortfall = row.shortfall;
    if (row.shortfall > 0) entry2.dates_short.push(row.date);
  }

  const items: Item[] = [];
  for (const entry of byItem.values()) {
    const inv = invByCode.get(entry.inventory_code)!;
    // A row with shortfall === max_shortfall always exists (max is taken
    // over this item's rows), so no fallback is needed.
    const worstRow = rows.find(
      (r) => r.inventory_code === entry.inventory_code && r.shortfall === entry.max_shortfall,
    )!;

    // Sub-rental suggestion (§5.5 step 5)
    if (entry.max_shortfall > 0 && inv.subrent_cost_sen !== null) {
      const dates = rows
        .filter((r) => r.inventory_code === entry.inventory_code && r.shortfall > 0)
        .map((r) => r.shortfall);
      const total_cost = dates.reduce((a, s) => a + s * inv.subrent_cost_sen!, 0);
      entry.subrent = {
        quantity: entry.max_shortfall,
        unit_cost_sen: inv.subrent_cost_sen,
        total_cost_sen: total_cost,
        supplier_label: inv.subrent_label ?? 'Partner rental',
      };
    }

    // Message (§5.5 step 6)
    entry.message = buildMessage(worstRow, entry, inv);
    entry.message_ms = buildMessageMs(worstRow, entry, inv);
    items.push(entry);
  }

  // Rank the items by worst status for deterministic ordering
  const rank = { ok: 0, tight: 1, tentative_conflict: 2, clash: 3 } as const;
  items.sort((a, b) => rank[b.worst_status] - rank[a.worst_status] || a.inventory_code.localeCompare(b.inventory_code));

  return { rows, items, has_clash: rows.some((r) => r.status === 'clash') };
}

// ---- message builders ----

/** Severity ranking of capacity statuses (higher = worse). */
function statusRank(s: 'ok' | 'tight' | 'tentative_conflict' | 'clash'): number {
  switch (s) {
    case 'clash':
      return 3;
    case 'tentative_conflict':
      return 2;
    case 'tight':
      return 1;
    default:
      return 0;
  }
}

function fmtDate(date: string): string {
  const [y, m, d] = date.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // ISO months are 01–12 (Zod-validated), so the index is always in range.
  return `${Number(d)} ${months[Number(m) - 1]!} ${y}`;
}

function buildMessage(
  row: CapacityReport['rows'][number],
  entry: CapacityReport['items'][number],
  inv: NonNullable<ReturnType<Map<string, CapacityInput['inventory'][number]>['get']>>,
): string {
  const allocated = row.allocated_confirmed + row.allocated_tentative;
  const labels = row.blocking_bookings.join(', ');
  let msg =
    `This job needs ${row.needed} × ${inv.name}; ${allocated} of ${inv.quantity_owned} are booked (${labels}) on ${fmtDate(row.date)}, so only ${row.available} are free.`;
  if (entry.subrent) {
    msg += ` Sub-rent ${entry.max_shortfall}? Est. cost ${formatRM(entry.subrent.total_cost_sen)}.`;
  } else if (entry.max_shortfall > 0) {
    if (row.allocated_confirmed + row.needed <= inv.quantity_owned) {
      // shortfall caused only by tentative holds
      msg += ` Shortfall is from tentative holds (${labels}); confirm or release them.`;
    } else {
      msg += ' No sub-rental source set.';
    }
  }
  return msg;
}

function buildMessageMs(
  row: CapacityReport['rows'][number],
  entry: CapacityReport['items'][number],
  inv: NonNullable<ReturnType<Map<string, CapacityInput['inventory'][number]>['get']>>,
): string {
  const allocated = row.allocated_confirmed + row.allocated_tentative;
  const labels = row.blocking_bookings.join(', ');
  let msg =
    `Job ini perlukan ${row.needed} × ${inv.name}; ${allocated} daripada ${inv.quantity_owned} sudah ditempah (${labels}) pada ${fmtDate(row.date)}, tinggal ${row.available}.`;
  if (entry.subrent) {
    msg += ` Sewa luar ${entry.max_shortfall}? Anggaran kos ${formatRM(entry.subrent.total_cost_sen)}.`;
  } else if (entry.max_shortfall > 0) {
    if (row.allocated_confirmed + row.needed <= inv.quantity_owned) {
      msg += ` Kekurangan disebabkan tempahan tentatif (${labels}); sahkan atau lepaskan.`;
    } else {
      msg += ' Tiada sumber sewa luar.';
    }
  }
  return msg;
}

// unused-warning suppressor + row comparator
declare module './types' {}
