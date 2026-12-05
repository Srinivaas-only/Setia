/** Production wiring for the pipeline service (admin client + env providers). */

import { getASR, getLLM } from '@/lib/ai/provider';
import { getAdminClient } from '@/lib/db/admin';
import type { Emit } from './emitter';
import type { ServiceDeps } from './service';

export function serviceDeps(emit?: Emit): ServiceDeps {
  return { db: getAdminClient(), asr: getASR(), llm: getLLM(), ...(emit ? { emit } : {}) };
}
