/**
 * components/brain/BrainTab.tsx — Brain tab wrapper (B66): holds the
 * ✓/✗ feedback state and posts marks to /api/jobs/:id/feedback; renders
 * BrainView with the replayed events.
 */

'use client';

import { useState } from 'react';
import { BrainView, type BrainViewStrings } from './BrainView';
import type { PipelineEvent } from '@/lib/pipeline/emitter';

export function BrainTab({
  jobId,
  quoteVersionId,
  events,
  strings,
}: {
  jobId: string;
  quoteVersionId: string | null;
  events: PipelineEvent[];
  strings: BrainViewStrings;
}): React.ReactElement {
  const [feedback, setFeedback] = useState<Record<string, boolean>>({});

  async function toggle(fieldPath: string, correct: boolean): Promise<void> {
    setFeedback((prev) => ({ ...prev, [fieldPath]: correct }));
    if (!quoteVersionId) return;
    try {
      await fetch(`/api/jobs/${jobId}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          quote_version_id: quoteVersionId,
          marks: [{ field_path: fieldPath, correct }],
        }),
      });
    } catch {
      // non-fatal: the UI state stays; a retry re-marks
    }
  }

  return (
    <div className="brain-reduced">
      <BrainView
        events={events}
        strings={strings}
        feedback={feedback}
        onToggleFeedback={(fieldPath, correct) => void toggle(fieldPath, correct)}
      />
    </div>
  );
}
