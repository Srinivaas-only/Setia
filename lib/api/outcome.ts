/** Map a service Outcome that produced no quote to the API error envelope. */

import type { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api/envelope';
import type { Outcome } from '@/lib/pipeline/service';

export function outcomeError(o: Outcome, code: 'ANSWER_FAILED' | 'CHANGE_FAILED'): NextResponse | null {
  if (o.kind === 'no_rate_card') {
    return errorResponse(409, 'NO_RATE_CARD', 'Set up your rate card first.', 'Sediakan rate card dahulu.');
  }
  if (o.kind === 'failed') return errorResponse(422, code, o.message, o.message_ms);
  return null;
}
