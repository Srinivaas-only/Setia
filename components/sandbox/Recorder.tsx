/**
 * components/sandbox/Recorder.tsx — shared voice recorder (TECH §8.3, B46).
 * MediaRecorder with isTypeSupported probing: webm/opus → webm → mp4
 * (Safari). 5 min cap (owner) — the sandbox passes 60 s. Level meter from
 * AnalyserNode peaks. Callback with (blob, mime).
 */

'use client';

import { useEffect, useRef, useState } from 'react';

export type RecorderProps = {
  maxSeconds?: number;
  onRecorded: (blob: Blob, mime: string) => void;
};

type RecorderState = 'idle' | 'recording' | 'denied' | 'unsupported';

function pickMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4';
  return null;
}

export function Recorder({ maxSeconds = 300, onRecorded }: RecorderProps): React.ReactElement {
  const [state, setState] = useState<RecorderState>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function start(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // level meter
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = (): void => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
        setLevel(Math.round(peak * 100) / 100);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      const mime = pickMime();
      if (!mime) {
        setState('unsupported');
        void audioCtx.close();
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mime });
        onRecorded(blob, mime);
        void audioCtx.close();
        setLevel(0);
      };
      recorder.start(250);
      setState('recording');
      setSeconds(0);
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= maxSeconds) {
            stop();
            return maxSeconds;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      if ((err as Error).name === 'NotAllowedError') setState('denied');
      else setState('unsupported');
    }
  }

  function stop(): void {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    cancelAnimationFrame(rafRef.current);
    recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setState('idle');
  }

  const mm = String(Math.floor(seconds / 60));
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="flex flex-col items-center gap-3">
      {state === 'recording' ? (
        <>
          {/* level meter */}
          <div className="h-2 w-48 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${Math.min(100, level * 100)}%` }} />
          </div>
          <div className="font-mono text-sm text-slate-600">{mm}:{ss}</div>
          <button
            type="button"
            onClick={stop}
            className="rounded-full bg-red-600 px-6 py-3 font-medium text-white hover:bg-red-500"
          >
            Stop
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => void start()}
          disabled={state === 'unsupported' || state === 'denied'}
          className="rounded-full bg-slate-900 px-6 py-3 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {state === 'denied' ? 'Mic denied — allow access' : state === 'unsupported' ? 'Recording not supported' : 'Record'}
        </button>
      )}
    </div>
  );
}
