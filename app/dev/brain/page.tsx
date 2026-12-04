/**
 * app/dev/brain/page.tsx — brain-view demo (B48 acceptance): replays the
 * s1 event log (mock provider + pipeline core, no DB) through BrainView.
 * Total animation budget 9–12 s per §9.1. Dev-only; not linked in prod nav.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BrainView } from '@/components/brain/BrainView';
import { runPipelineCore } from '@/lib/pipeline/run';
import { inMemoryEmitter, type PipelineEvent } from '@/lib/pipeline/emitter';
import { mockProvider } from '@/lib/ai/mock';
import { demoAVCatalogue, demoAVRules, demoAVInventory, demoAVAllocations } from '@/lib/engine/__tests__/fixtures/demo-av';
import { demoAVWorkspace } from '@/scripts/seed-data';

export const dynamic = 'force-dynamic';

const BRAINT = {
  transcript: 'Transcript',
  spec: 'What Setia understood',
  match: 'Matched to rate card',
  receipt: 'Quote',
  capacity: 'Gear check',
  question: 'Question',
  ready: 'Draft ready — approve when you are.',
  error: 'Run failed',
  skip: 'Skip',
  receiptSubtotal: 'Subtotal',
  receiptTotal: 'Total',
  receiptDeposit: 'Deposit',
  receiptAutoTag: 'auto',
  receiptUnpriced: 'needs your answer',
};

async function buildS1Events(): Promise<PipelineEvent[]> {
  const fixturePath = path.join(process.cwd(), 'fixtures', 'sandbox', 's1-manglish-promoter.json');
  const s1 = JSON.parse(readFileSync(fixturePath, 'utf8')) as { transcript: string; company: string };

  const { emit, events } = inMemoryEmitter();
  await runPipelineCore(
    {
      runId: 'dev-brain-demo',
      runKind: 'new_job',
      company: s1.company,
      input: {
        kind: 'text',
        text: s1.transcript,
        channel: 'test',
        message_date: '2026-12-04',
        message_weekday: 'Friday',
        client_label: 'Client A',
      },
      ctx: {
        workspace_name: demoAVWorkspace.name,
        vertical_label: (demoAVWorkspace.config as { vertical_label: string }).vertical_label,
        is_demo: true,
        config: demoAVWorkspace.config,
        extraction_hints: (demoAVWorkspace.config as { extraction_hints: string[] }).extraction_hints,
        catalogue: demoAVCatalogue,
        rules: demoAVRules,
        inventory: demoAVInventory,
        allocations: demoAVAllocations,
      },
      asrProvider: mockProvider,
      llmProvider: mockProvider,
      hooks: {
        paymentsFor: () => [],
        nextQuestionId: () => 'q-dev-1',
      },
    },
    emit,
  );
  return events;
}

export default async function DevBrainPage(): Promise<React.ReactElement> {
  const events = await buildS1Events();

  return (
    <main className="mx-auto max-w-2xl p-4 md:p-8">
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Brain view demo — s1 (Manglish promoter)</h1>
      <p className="mb-6 text-sm text-slate-500">
        Replays the s1 fixture through the pipeline (mock provider) with §9.1 pacing. Dev-only page.
      </p>
      <div className="brain-reduced">
        <BrainView events={events} strings={BRAINT} />
      </div>
    </main>
  );
}
