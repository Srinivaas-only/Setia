/**
 * lib/sse.ts — SSE response helpers (TECH §7.3, B37).
 * Each SSE message: `id: {seq}\nevent: {type}\ndata: {json}\n\n`.
 * Heartbeat comment every 15 s. Last-Event-ID resume support is owned by
 * the route handler (it knows the tail buffer).
 *
 * Money rule reminder: no money handled here.
 */

import type { PipelineEvent } from '@/lib/pipeline/emitter';

/** Encode one SSE frame. */
export function encodeSse(seq: number, event: PipelineEvent): string {
  const data = JSON.stringify(event);
  return `id: ${seq}\nevent: ${event.type}\ndata: ${data}\n\n`;
}

/** Heartbeat comment frame. */
export const SSE_HEARTBEAT = ': keep-alive\n\n';

/** Standard SSE headers (no-store per route rules). */
export const SSE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/** Build a streaming Response from an async generator of PipelineEvents. */
export function sseResponse(
  events: AsyncGenerator<PipelineEvent, void, unknown>,
  opts: { heartbeatMs?: number } = {},
): Response {
  const { heartbeatMs = 15_000 } = opts;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let seq = 0;
      let closed = false;
      const push = (chunk: string): void => {
        if (!closed) controller.enqueue(encoder.encode(chunk));
      };
      // heartbeat interval
      const hb = setInterval(() => push(SSE_HEARTBEAT), heartbeatMs);
      try {
        for await (const event of events) {
          seq += 1;
          push(encodeSse(seq, event));
        }
      } catch {
        // client disconnect or stage error — the route logs the real cause
      } finally {
        clearInterval(hb);
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
