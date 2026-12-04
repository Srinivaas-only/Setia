/**
 * components/brain/Waveform.tsx — stage 1 Listen (TECH §9.1): 64 peaks draw
 * left→right with a duration label. CSS animation (scaleY); reduced-motion
 * handled by BrainView (queue releases instantly).
 */

'use client';

export function Waveform({ peaks, durationS }: { peaks: number[]; durationS: number }): React.ReactElement {
  return (
    <div className="flex items-end gap-[2px]" aria-hidden>
      {peaks.map((p, i) => (
        <span
          key={i}
          className="w-[3px] rounded-sm bg-teal-500"
          style={{
            height: `${Math.max(4, Math.round(p * 48))}px`,
            opacity: 0.85,
            animation: 'brain-wave-draw 600ms ease-out both',
            animationDelay: `${i * 9}ms`,
            transformOrigin: 'bottom',
          }}
        />
      ))}
      <span className="ml-2 text-xs tabular-nums text-slate-500">{durationS}s</span>
    </div>
  );
}
