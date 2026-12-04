/**
 * components/console/AuditTimeline.tsx — job audit trail (TECH §8.3 Audit
 * tab, B77): input received (channel, duration) → transcript (redacted) →
 * version created → question asked/answered → approval (who, when,
 * channel) → PDF → client viewed/accepted → payments. Each node links to
 * its version. Pure presentational (server component): takes typed rows.
 */

import { FileText, MessageSquare, Paperclip, Pencil, Receipt, Trophy, Eye, Banknote, Check } from 'lucide-react';
import type { Dict } from '@/lib/i18n';
import { formatRM } from '@/lib/engine/money';

export type AuditNode = {
  at: string; // ISO
  kind:
    | 'input_received'
    | 'transcript'
    | 'version_created'
    | 'question_asked'
    | 'question_answered'
    | 'approval'
    | 'pdf'
    | 'client_viewed'
    | 'client_accepted'
    | 'payment'
    | 'other';
  label: string;
  detail?: string | null;
  amount_sen?: number | null;
  version?: number | null;
  source?: string | null;
};

const ICONS: Record<AuditNode['kind'], React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  input_received: Paperclip,
  transcript: FileText,
  version_created: Pencil,
  question_asked: MessageSquare,
  question_answered: Check,
  approval: Trophy,
  pdf: Receipt,
  client_viewed: Eye,
  client_accepted: Check,
  payment: Banknote,
  other: FileText,
};

export type AuditTimelineStrings = Dict['auditTimeline'];

export function AuditTimeline({ nodes, strings }: { nodes: AuditNode[]; strings: AuditTimelineStrings }): React.ReactElement {
  if (nodes.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">{strings.empty}</p>;
  }
  return (
    <ol className="relative space-y-0">
      {nodes.map((n, i) => {
        const Icon = ICONS[n.kind];
        return (
          <li key={`${n.at}-${i}`} className="relative flex gap-3 pb-4">
            {/* connector */}
            {i < nodes.length - 1 ? <span className="absolute left-[15px] top-8 h-full w-px bg-slate-200" aria-hidden /> : null}
            <span className="z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white">
              <Icon className="h-4 w-4 text-slate-600" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <p className="text-sm font-medium text-slate-800">
                {n.label}
                {n.version !== null && n.version !== undefined ? <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">v{n.version}</span> : null}
              </p>
              {n.detail ? <p className="mt-0.5 truncate text-xs text-slate-500">{n.detail}</p> : null}
              {n.amount_sen !== null && n.amount_sen !== undefined ? (
                <p className="mt-0.5 text-right text-sm tabular-nums text-slate-900">{formatRM(n.amount_sen)}</p>
              ) : null}
              <p className="mt-0.5 text-xs text-slate-400">
                {new Date(n.at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })}
                {n.source ? ` · ${n.source}` : ''}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
