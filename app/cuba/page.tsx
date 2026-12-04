/**
 * app/cuba/page.tsx — public sandbox page (TECH §8.2, B62).
 * Desktop 3 columns / mobile stacked: DemoBanner, CompanySwitcher (resets
 * state + swaps samples), SampleCards (play + send), Recorder (60 s) +
 * "Type instead", centre BrainView (live SSE), right rail QuestionCard /
 * ApprovePanel / DiffView / CapacityBadges / VersionTimeline. States:
 * idle, running, question, draft_ready, approved, rate_limited, error,
 * mic_denied. Reset clears the state token. No login; nothing recorded is
 * stored (server: audio memory-only, judge_sandbox events only).
 */

import { CubaSandbox } from '@/components/sandbox/CubaSandbox';
import { getDict } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Cuba Setia — demo',
  description: 'Try Setia with demo data. No login, nothing stored.',
  robots: { index: false },
};

export default async function CubaPage(): Promise<React.ReactElement> {
  const t = await getDict();
  return (
    <main className="min-h-screen bg-slate-50">
      <CubaSandbox strings={t.cuba} />
    </main>
  );
}
