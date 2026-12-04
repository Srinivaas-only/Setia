/**
 * lib/brain/useRunStream.ts — live SSE consumption for the brain view
 * (B49, TECH §9.2): fetch + eventsource-parser (POST-initiated streams are
 * not supported by the native EventSource, and we need event ids for
 * Last-Event-ID resume). Feeds PipelineEvents into state as they arrive.
 */

'use client';

import { useEffect, useRef, useState } from 'react';
import { createParser, type EventSourceMessage } from 'eventsource-parser';
import type { PipelineEvent } from '@/lib/pipeline/emitter';

export type RunStreamState = {
  events: PipelineEvent[];
  done: boolean;
  error: string | null;
};

export function useRunStream(streamUrl: string | null, lastEventId = 0): RunStreamState {
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(lastEventId);

  useEffect(() => {
    if (!streamUrl) return;
    setEvents([]);
    setDone(false);
    setError(null);
    const controller = new AbortController();

    const run = async (): Promise<void> => {
      try {
        const res = await fetch(streamUrl, {
          signal: controller.signal,
          headers: idRef.current > 0 ? { 'last-event-id': String(idRef.current) } : undefined,
        });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          setError(body?.error?.message ?? `Stream failed (${res.status})`);
          return;
        }
        const parser = createParser({
          onEvent(ev: EventSourceMessage) {
            if (ev.id) idRef.current = Number(ev.id) || idRef.current;
            if (!ev.event) return;
            try {
              const parsed = JSON.parse(ev.data) as PipelineEvent;
              setEvents((prev) => [...prev, parsed]);
              if (parsed.type === 'run.done' || parsed.type === 'run.error') setDone(true);
            } catch {
              // malformed frame — ignore, the order validator owns semantics
            }
          },
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done: readerDone } = await reader.read();
          if (value) parser.feed(decoder.decode(value, { stream: true }));
          if (readerDone) break;
        }
        setDone(true);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setError((err as Error).message);
      }
    };
    void run();

    return () => controller.abort();
  }, [streamUrl]);

  return { events, done, error };
}
