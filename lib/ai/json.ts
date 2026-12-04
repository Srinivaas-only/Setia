/**
 * lib/ai/json.ts — completeJSON: parse + Zod + one repair retry (TECH §6.2).
 *
 * 1. call complete(json: true) — the adapter owns response_format
 *    (json_schema, falling back to json_object on 400);
 * 2. strip markdown fences, take first `{` → last `}`, JSON.parse;
 * 3. zod safeParse; on failure ONE repair attempt (assistant echo + user
 *    "Your JSON failed validation: … Return the corrected JSON only.");
 * 4. still failing → {ok:false}; semantic validator runs after schema
 *    validation and may correct in code (never by re-asking the LLM).
 *
 * Money rule reminder: no money handled here (schema payloads may carry
 * *_sen fields but this module only validates shapes).
 */

import type { z } from 'zod';
import type { ChatMessage, CompleteOpts, AIProvider } from './provider';

export type CompleteJSONResult<T> =
  | { ok: true; data: T; attempts: number }
  | { ok: false; error: 'INVALID_JSON' | 'SCHEMA' | 'PROVIDER'; detail: string };

/** Strip code fences and take the outermost JSON object. */
export function extractJsonObject(text: string): string {
  let t = text.trim();
  // ```json … ``` (some ILMU models emit fences)
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(t);
  if (fence) t = fence[1]!.trim();
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) return t;
  return t.slice(first, last + 1);
}

export type SemanticValidator<T> = (data: T) => T;

export async function completeJSON<T>(
  schema: z.ZodType<T>,
  messages: ChatMessage[],
  opts: CompleteOpts,
  provider: AIProvider,
  semanticValidator?: SemanticValidator<T>,
): Promise<CompleteJSONResult<T>> {
  let attempts = 0;
  let convo: ChatMessage[] = messages;
  try {
    for (let round = 0; round < 2; round++) {
      attempts += 1;
      const { text } = await provider.complete(convo, { ...opts, json: true });
      let parsed: unknown;
      try {
        parsed = JSON.parse(extractJsonObject(text));
      } catch (err) {
        if (round === 0) {
          convo = repairConvo(convo, text, `invalid JSON: ${(err as Error).message}`);
          continue;
        }
        return { ok: false, error: 'INVALID_JSON', detail: (err as Error).message };
      }
      const res = schema.safeParse(parsed);
      if (res.success) {
        const data = semanticValidator ? semanticValidator(res.data) : res.data;
        return { ok: true, data, attempts };
      }
      if (round === 0) {
        convo = repairConvo(convo, text, zodIssues(res.error));
        continue;
      }
      return { ok: false, error: 'SCHEMA', detail: zodIssues(res.error) };
    }
    return { ok: false, error: 'SCHEMA', detail: 'unreachable: two rounds exhausted' };
  } catch (err) {
    return { ok: false, error: 'PROVIDER', detail: (err as Error).message };
  }
}

function zodIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 10)
    .map((i) => `${i.path.join('.')}: ${i.message}`)
    .join('; ');
}

function repairConvo(convo: ChatMessage[], badOutput: string, issueText: string): ChatMessage[] {
  return [
    ...convo,
    { role: 'assistant', content: badOutput },
    { role: 'user', content: `Your JSON failed validation: ${issueText}. Return the corrected JSON only.` },
  ];
}
