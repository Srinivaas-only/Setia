/**
 * components/quote/VersionPicker.tsx — v1, v2, v3 chips with an approved
 * tick (TECH §8.3, B47).
 */

'use client';

export type VersionOption = { version: number; approved: boolean };

export function VersionPicker({
  versions,
  selected,
  onSelect,
}: {
  versions: VersionOption[];
  selected: number;
  onSelect: (version: number) => void;
}): React.ReactElement {
  return (
    <div className="flex gap-1">
      {versions.map((v) => (
        <button
          key={v.version}
          type="button"
          onClick={() => onSelect(v.version)}
          className={`rounded-full px-3 py-1 text-xs font-medium ${
            selected === v.version ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          v{v.version}
          {v.approved ? ' ✓' : ''}
        </button>
      ))}
    </div>
  );
}
