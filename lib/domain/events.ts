import { z } from 'zod';

/**
 * Event type names + payload schemas — TECH_SPEC §11.6 catalogue.
 * `source` is set by server code, never from request input.
 */

export const EventSource = z.enum(['real_user', 'real_revoiced', 'team_test', 'judge_sandbox', 'seed']);
export type EventSource = z.infer<typeof EventSource>;

export const EventTypeName = z.enum([
  'input.received',
  'asr.completed',
  'audio.deleted',
  'extraction.completed',
  'extraction.failed',
  'question.asked',
  'question.answered',
  'quote.version_created',
  'change.requested',
  'change.applied',
  'capacity.clash_detected',
  'subrental.drafted',
  'approval.granted',
  'reply.drafted',
  'pdf.generated',
  'pdf.failed',
  'quote.viewed',
  'quote.accepted',
  'payment.recorded',
  'booking.updated',
  'ratecard.imported',
  'ratecard.published',
  'job.deleted',
  'ratecard.item_updated',
  'telegram.linked',
  'telegram.update',
  'extraction.field_marked',
  'sandbox.run',
  'sandbox.answer',
  'sandbox.approve',
]);
export type EventTypeName = z.infer<typeof EventTypeName>;

/** Actor types on the append-only events table. */
export const ActorType = z.enum(['user', 'system', 'ai', 'client', 'anonymous']);
export type ActorType = z.infer<typeof ActorType>;

/**
 * Payloads never contain transcripts of sandbox custom input, names, phones
 * or bank data; owner events may contain the redacted transcript id (not text).
 */
export const EventPayload = z.record(z.string(), z.unknown());
export type EventPayload = z.infer<typeof EventPayload>;
