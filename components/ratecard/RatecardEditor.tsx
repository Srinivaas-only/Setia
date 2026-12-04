/**
 * components/ratecard/RatecardEditor.tsx — clone active → draft, edit draft
 * inline (items + rules), Publish vN+1 (TECH §8.6, B57). Writes go directly
 * through the browser Supabase client (RLS: owner/manager). Money: RM text
 * inputs parsed to integer sen ONCE via parseRMInput; the DB never sees a
 * float. Percentages are bps in the DB — % ÷ 100 in the form.
 */

'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatRM, parseRMInput } from '@/lib/engine/money';
import type { CardRow, ItemRow, RuleRow } from '@/app/console/ratecard/page';

type Props = {
  workspaceId: string;
  cards: CardRow[];
  items: ItemRow[];
  rules: RuleRow[];
};

type DraftItem = ItemRow & { rate_card_id?: string; dirty?: boolean };
type DraftRule = RuleRow & { rate_card_id?: string; dirty?: boolean };

function useBrowserClient(): SupabaseClient {
  return useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321',
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_placeholder',
      ),
    [],
  );
}

export function RatecardEditor({ workspaceId, cards, items, rules }: Props): React.ReactElement {
  const router = useRouter();
  const supabase = useBrowserClient();

  const activeCard = cards.find((c) => c.is_active) ?? null;
  const draftCard = cards.find((c) => !c.is_active) ?? null;
  const editCard = draftCard ?? activeCard;
  const isDraft = editCard !== null && !editCard.is_active;

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // items/rules of the card being edited, with pending edits
  const [draftItems, setDraftItems] = useState<DraftItem[]>(() =>
    items.filter((i) => i.id.startsWith(editCard ? `${editCard.id}:` : 'none:')),
  );
  const [draftRules, setDraftRules] = useState<DraftRule[]>(() =>
    rules.filter((r) => r.id.startsWith(editCard ? `${editCard.id}:` : 'none:')),
  );

  /** Clone the active card → new draft version (items + rules copied). */
  async function cloneToDraft(): Promise<void> {
    if (!activeCard) return;
    setBusy('clone');
    setError(null);
    try {
      const nextVersion = Math.max(...cards.map((c) => c.version)) + 1;
      const { data: newCard, error: cardErr } = await supabase
        .from('rate_cards')
        .insert({
          workspace_id: workspaceId,
          name: `${activeCard.name} (draft v${nextVersion})`,
          version: nextVersion,
          is_active: false,
        })
        .select('id, name, version, is_active')
        .single();
      if (cardErr || !newCard) throw new Error(cardErr?.message ?? 'clone failed');
      const card = newCard as CardRow;

      // copy items
      const srcItems = items.filter((i) => i.id.startsWith(`${activeCard.id}:`));
      const { data: insertedItems } = await supabase
        .from('rate_items')
        .insert(
          srcItems.map((i) => ({
            workspace_id: workspaceId,
            rate_card_id: card.id,
            code: i.code,
            name: i.name,
            category: i.category,
            unit_type: i.unit_type,
            unit_label: i.unit_label,
            rate_sen: i.rate_sen,
            cost_sen: i.cost_sen,
            tier_basis: i.tier_basis,
            aliases: i.aliases ?? [],
            is_package: i.is_package,
            rehearsal_applicable: i.rehearsal_applicable,
            ot_eligible: i.ot_eligible,
            sort_order: i.sort_order,
            active: i.active,
          })),
        )
        .select('rate_card_id, code, name, category, unit_type, unit_label, rate_sen, cost_sen, tier_basis, aliases, is_package, rehearsal_applicable, ot_eligible, sort_order, active');

      // copy rules (single-kind rows for this card)
      const srcRules = rules.filter((r) => r.id.startsWith(`${activeCard.id}:`));
      if (srcRules.length > 0) {
        await supabase.from('rules').insert(
          srcRules.map((r) => ({
            workspace_id: workspaceId,
            rate_card_id: card.id,
            kind: r.kind,
            name: r.name,
            params: r.params,
            active: r.active,
          })),
        );
      }

      setDraftItems(((insertedItems ?? []) as (Omit<DraftItem, 'id'> & { rate_card_id: string })[]).map((r) => ({ ...r, id: `${card.id}:${r.code}` })));
      setDraftRules(srcRules.map((r) => ({ ...r, rate_card_id: card.id, id: `${card.id}:${r.kind}` })));
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Save one item's inline edit (rate/cost in RM → sen). */
  async function saveItem(item: DraftItem, patch: Partial<DraftItem>): Promise<void> {
    if (!editCard) return;
    setBusy(`item:${item.code}`);
    setError(null);
    try {
      const { error: upErr } = await supabase
        .from('rate_items')
        .update(patch)
        .eq('rate_card_id', editCard.id)
        .eq('code', item.code);
      if (upErr) throw new Error(upErr.message);
      setDraftItems((prev) => prev.map((it) => (it.code === item.code ? { ...it, ...patch } : it)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Save a rule's params (SST/deposit). */
  async function saveRule(kind: string, params: Record<string, unknown>): Promise<void> {
    if (!editCard) return;
    setBusy(`rule:${kind}`);
    setError(null);
    try {
      const { error: upErr } = await supabase.from('rules').update({ params }).eq('rate_card_id', editCard.id).eq('kind', kind);
      if (upErr) throw new Error(upErr.message);
      setDraftRules((prev) => prev.map((r) => (r.kind === kind ? { ...r, params } : r)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Publish: activate this card, deactivate the old active. */
  async function publish(): Promise<void> {
    if (!editCard || !isDraft) return;
    setBusy('publish');
    setError(null);
    try {
      const { error: offErr } = await supabase.from('rate_cards').update({ is_active: false }).eq('is_active', true).eq('workspace_id', workspaceId);
      if (offErr) throw new Error(offErr.message);
      const { error: onErr } = await supabase.from('rate_cards').update({ is_active: true }).eq('id', editCard.id);
      if (onErr) throw new Error(onErr.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const taxRule = draftRules.find((r) => r.kind === 'tax');
  const depositRule = draftRules.find((r) => r.kind === 'deposit');

  return (
    <div className="space-y-6">
      {/* card header */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-800">
          {activeCard ? `Active: v${activeCard.version}` : 'No active card'}
        </span>
        {draftCard ? (
          <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-medium text-blue-800">Draft: v{draftCard.version}</span>
        ) : null}
        {!isDraft && activeCard ? (
          <button
            type="button"
            disabled={busy === 'clone'}
            onClick={() => void cloneToDraft()}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Edit (clone to draft)
          </button>
        ) : null}
        {isDraft ? (
          <button
            type="button"
            disabled={busy === 'publish'}
            onClick={() => void publish()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            Publish rate card v{editCard!.version}
          </button>
        ) : null}
        {!isDraft ? <span className="text-xs text-slate-500">Active card is read-only — clone to edit.</span> : null}
      </div>

      {/* Rules form (P0: SST + deposit) */}
      <RulesForm
        tax={taxRule ?? null}
        deposit={depositRule ?? null}
        disabled={!isDraft}
        busy={busy}
        onSaveRule={(kind, params) => void saveRule(kind, params)}
      />

      {/* Items table */}
      <ItemsTable items={draftItems} disabled={!isDraft} busy={busy} onSaveItem={(item, patch) => void saveItem(item, patch)} />

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RulesForm (P0: SST + deposit; percentages shown as %, stored as bps)

function RulesForm({
  tax,
  deposit,
  disabled,
  busy,
  onSaveRule,
}: {
  tax: DraftRule | null;
  deposit: DraftRule | null;
  disabled: boolean;
  busy: string | null;
  onSaveRule: (kind: string, params: Record<string, unknown>) => void;
}): React.ReactElement {
  const taxParams = (tax?.params ?? {}) as {
    sst_registered?: boolean;
    rate_bps_by_category?: Record<string, number>;
    default_rate_bps?: number;
    label?: string;
    confirm_note?: string;
  };
  const depositParams = (deposit?.params ?? {}) as { rate_bps?: number; basis?: string; round_to_sen?: number };

  const [sstRegistered, setSstRegistered] = useState(taxParams.sst_registered ?? false);
  const [ratesByCat, setRatesByCat] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [cat, bps] of Object.entries(taxParams.rate_bps_by_category ?? {})) out[cat] = String(bps / 100);
    return out;
  });
  const [depositPct, setDepositPct] = useState(String((depositParams.rate_bps ?? 0) / 100));
  const [depositBasis, setDepositBasis] = useState(depositParams.basis ?? 'subtotal');

  const pctToBps = (pct: string): number | null => {
    const n = Number(pct);
    if (!Number.isFinite(n) || n < 0 || n > 100) return null;
    return Math.round(n * 100);
  };

  return (
    <section className="space-y-4">
      {/* SST card */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">SST (per category)</h2>
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={sstRegistered}
            disabled={disabled}
            onChange={(e) => setSstRegistered(e.target.checked)}
            className="h-4 w-4"
          />
          SST-registered
        </label>
        <div className="mt-3 space-y-2">
          {Object.keys(ratesByCat).length === 0 ? (
            <p className="text-sm text-slate-500">No categories in this tax rule.</p>
          ) : (
            Object.entries(ratesByCat).map(([cat, pct]) => (
              <label key={cat} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-600">{cat}</span>
                <span className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={pct}
                    disabled={disabled || !sstRegistered}
                    onChange={(e) => setRatesByCat((prev) => ({ ...prev, [cat]: e.target.value }))}
                    className="w-20 rounded border border-slate-200 px-2 py-1.5 text-right tabular-nums"
                  />
                  <span className="text-slate-400">%</span>
                </span>
              </label>
            ))
          )}
        </div>
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
          {taxParams.confirm_note ?? 'Confirm with your accountant.'}
        </p>
        <button
          type="button"
          disabled={disabled || busy === 'rule:tax' || !tax}
          onClick={() => {
            const rateBps: Record<string, number> = {};
            for (const [cat, pct] of Object.entries(ratesByCat)) {
              const bps = pctToBps(pct);
              if (bps === null) return;
              rateBps[cat] = bps;
            }
            onSaveRule('tax', {
              ...(tax?.params ?? {}),
              sst_registered: sstRegistered,
              rate_bps_by_category: rateBps,
            });
          }}
          className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          Save SST
        </button>
      </div>

      {/* Deposit card */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-800">Deposit</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="text"
              inputMode="decimal"
              value={depositPct}
              disabled={disabled}
              onChange={(e) => setDepositPct(e.target.value)}
              className="w-20 rounded border border-slate-200 px-2 py-1.5 text-right tabular-nums"
            />
            <span className="text-slate-400">%</span>
          </label>
          <select
            value={depositBasis}
            disabled={disabled}
            onChange={(e) => setDepositBasis(e.target.value)}
            className="rounded border border-slate-200 px-2 py-1.5"
          >
            <option value="subtotal">of subtotal (pre-SST)</option>
            <option value="total">of total</option>
          </select>
          <button
            type="button"
            disabled={disabled || busy === 'rule:deposit' || !deposit}
            onClick={() => {
              const bps = pctToBps(depositPct);
              if (bps === null) return;
              onSaveRule('deposit', {
                ...(deposit?.params ?? {}),
                rate_bps: bps,
                basis: depositBasis,
              });
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            Save deposit
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// ItemsTable (inline rate/cost edits; RM → sen via parseRMInput)

function ItemsTable({
  items,
  disabled,
  busy,
  onSaveItem,
}: {
  items: DraftItem[];
  disabled: boolean;
  busy: string | null;
  onSaveItem: (item: DraftItem, patch: Partial<DraftItem>) => void;
}): React.ReactElement {
  const [editRate, setEditRate] = useState<Record<string, string>>({});
  const [editCost, setEditCost] = useState<Record<string, string>>({});

  return (
    <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2 font-medium">Code</th>
            <th className="px-3 py-2 font-medium">Name</th>
            <th className="px-2 py-2 font-medium">Category</th>
            <th className="px-2 py-2 font-medium">Unit</th>
            <th className="px-2 py-2 text-right font-medium">Rate</th>
            <th className="px-2 py-2 text-right font-medium">Cost</th>
            <th className="px-3 py-2 font-medium" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-3 py-2 text-slate-500">{item.code}</td>
              <td className="px-3 py-2 text-slate-800">{item.name}</td>
              <td className="px-2 py-2 text-slate-600">{item.category}</td>
              <td className="px-2 py-2 text-slate-500">{item.unit_label}</td>
              <td className="px-2 py-2 text-right">
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={disabled}
                  value={editRate[item.code] ?? formatRM(item.rate_sen).replace('RM', '')}
                  onChange={(e) => setEditRate((prev) => ({ ...prev, [item.code]: e.target.value }))}
                  className="w-24 rounded border border-slate-200 px-2 py-1 text-right tabular-nums disabled:border-transparent disabled:bg-transparent"
                  aria-label={`Rate: ${item.name}`}
                />
              </td>
              <td className="px-2 py-2 text-right">
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={disabled || item.cost_sen === null}
                  value={editCost[item.code] ?? (item.cost_sen === null ? '—' : formatRM(item.cost_sen).replace('RM', ''))}
                  onChange={(e) => setEditCost((prev) => ({ ...prev, [item.code]: e.target.value }))}
                  className="w-24 rounded border border-slate-200 px-2 py-1 text-right tabular-nums disabled:border-transparent disabled:bg-transparent"
                  aria-label={`Cost: ${item.name}`}
                />
              </td>
              <td className="px-3 py-2 text-right">
                <button
                  type="button"
                  disabled={disabled || busy === `item:${item.code}`}
                  onClick={() => {
                    const rate = parseRMInput(editRate[item.code] ?? formatRM(item.rate_sen).replace('RM', ''));
                    const costInput = editCost[item.code];
                    const cost = costInput === undefined ? item.cost_sen : costInput === '—' ? null : parseRMInput(costInput);
                    if (rate === null || (costInput !== undefined && costInput !== '—' && cost === null)) return;
                    onSaveItem(item, { rate_sen: rate, ...(cost !== undefined ? { cost_sen: cost } : {}) });
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Save
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {items.length === 0 ? <p className="p-4 text-sm text-slate-500">No items.</p> : null}
    </section>
  );
}
