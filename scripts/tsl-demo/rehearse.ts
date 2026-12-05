/**
 * scripts/tsl-demo/rehearse.ts — run the demo lines through the real AI and
 * database on the synthetic workspace, print what the bot would say, then
 * delete the jobs it created.
 *
 *   npx tsx --env-file=.env.local scripts/tsl-demo/rehearse.ts [note numbers...]
 */

import { readFileSync } from 'node:fs';
import { approveVersion } from '../../lib/pipeline/approve';
import { serviceDeps } from '../../lib/pipeline/deps';
import { availabilityReport, moneyReport, outReport, paymentPlan, planLines, recordPayment, supplierReport, todayIn, workspaceConfig } from '../../lib/pipeline/reports';
import { answerQuestion, applyChange, startNote, type Outcome } from '../../lib/pipeline/service';
import { formatDiffMessage, formatDraftMessage } from '../../lib/telegram/format';

type Note = { id: number; title: string; say: string; change?: string };

async function main(): Promise<void> {
  const notes = (JSON.parse(readFileSync('data/tsl-synthetic/voice_notes.json', 'utf8')) as Note[]);
  const only = process.argv.slice(2).map(Number).filter(Boolean);
  const deps = serviceDeps();
  const { data: ws } = await deps.db.from('workspaces').select('id').eq('slug', 'tsl-demo').single();
  const workspaceId = (ws as { id: string }).id;
  const { data: m } = await deps.db.from('memberships').select('user_id').eq('workspace_id', workspaceId).limit(1).single();
  const actor = { userId: (m as { user_id: string }).user_id, isTeam: true };
  const base = { workspaceId, actor, channel: 'web' as const };
  const created = new Set<string>();
  const config = await workspaceConfig(deps.db, workspaceId);
  const today = todayIn();

  const settle = async (start: Outcome): Promise<Outcome> => {
    let o = start;
    for (let i = 0; o.kind === 'question' && i < 5; i++) {
      created.add(o.jobId);
      console.log(`❓ ${o.question.question}  [${o.question.options.map((x) => x.label).join(' | ')}]`);
      const choice = /rate card/i.test(o.question.question) ? o.question.options.filter((x) => x.id !== 'free').at(-1)! : o.question.options[0]!;
      o = await answerQuestion(deps, {
        ...base,
        questionId: o.question.id,
        ...(choice.id === 'free' ? { freeText: '20 January 2027' } : { optionId: choice.id }),
      });
    }
    return o;
  };

  try {
    if (only.length === 0) {
      console.log(await availabilityReport(deps.db, workspaceId, '2026-12-19'));
      console.log(`\n${await outReport(deps.db, workspaceId, today)}`);
      console.log(`\n${await moneyReport(deps.db, workspaceId, today)}`);
      console.log(`\n${await supplierReport(deps.db, workspaceId, 'lighting')}`);
    }
    for (const n of notes.filter((x) => only.length === 0 || only.includes(x.id))) {
      console.log(`\n================ ${n.id}. ${n.title}\n🎙 ${n.say}`);
      const o = await settle(await startNote(deps, { ...base, mode: 'new', text: n.say }));
      if (o.kind !== 'draft') {
        console.log('OUTCOME', JSON.stringify(o).slice(0, 400));
        continue;
      }
      created.add(o.jobId);
      const t = o.result.totals;
      const plan = planLines(paymentPlan(t.total_sen, t.deposit_required_sen, config.payment_schedule));
      console.log(formatDraftMessage(o.spec, o.result, o.spec.client_label ?? 'Client', { version: o.version, plan }).text);
      if (!n.change || !o.result.can_approve) continue;
      const a = await approveVersion({ db: deps.db, llm: deps.llm }, { versionId: o.versionId, workspaceId, actor, channel: 'web' });
      if (!a.ok) throw new Error(`approve: ${a.message}`);
      console.log(`✅ approved, date on hold: ${a.dateOnHold}\n${a.replyDraft}`);
      console.log(await recordPayment(deps.db, { workspaceId, jobId: o.jobId, userId: actor.userId, amountText: '', today, source: 'seed' }));
      console.log(`🎙 ${n.change}`);
      const c = await settle(await applyChange(deps, { ...base, jobId: o.jobId, text: n.change }));
      if (c.kind === 'draft' && c.diff) {
        const ct = c.result.totals;
        console.log(formatDiffMessage(c.spec, c.result, c.diff, c.changeSummary?.en ?? c.diff.summary, { version: c.version, plan: planLines(paymentPlan(ct.total_sen, ct.deposit_required_sen, config.payment_schedule)) }).text);
      } else console.log('OUTCOME', JSON.stringify(c).slice(0, 400));
    }
  } finally {
    for (const id of created) {
      const { error } = await deps.db.rpc('delete_job', { p_job: id });
      if (error) console.error(`cleanup ${id}: ${error.message}`);
    }
    console.log(`\ncleaned up ${created.size} rehearsal job(s)`);
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
